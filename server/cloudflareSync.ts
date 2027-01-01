import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { CloudflareEntry, CloudflareState } from '../shared/cloudflare.ts';
import { checkEntry, guardedRanges } from './blocklistGuards.ts';
import { CloudflareBusy, type CloudflareClient, cloudflareClient, type RemoteItem } from './cloudflareApi.ts';
import { ACTIVE_BANS_MAX } from './connectors/sqliteReader.ts';
import type { Db } from './db/index.ts';
import { cloudflareEntries, cloudflareTargets, hosts } from './db/schema.ts';
import { AppError } from './errors.ts';
import { signedInIps } from './jailOps.ts';
import { ignoreOverview } from './jailSettings.ts';
import { notifyCloudflare } from './notifications.ts';
import { safeRangeOf } from './safeRanges.ts';

// Once a minute, the running bans of the chosen jails compared with what Cloudflare holds from
// BanviewR, and the difference sent. A restart of fail2ban or of BanviewR sends nothing again.

const SYNC_MS = 60_000;
// Cloudflare's own content is read again this often, in case someone changed it there
const RECHECK_MS = 60 * 60 * 1000;
// Asked to slow down: 2 minutes, then twice as long each time, or what Cloudflare says
const WAIT_FIRST_MS = 2 * 60_000;
const WAIT_MAX_MS = 15 * 60_000;
// Waiting longer than this is worth telling
const WAIT_LONG_MS = 15 * 60_000;
const IGNORE_KEPT_MS = 10 * 60 * 1000;
// More blocks than this, and more than half of them, gone before their ban ended: fail2ban lost its
// database or a jail is down, a person decides
const HELD_MIN = 20;
const FULL_SHARE = 0.8;
// RFC 5737: an address no one has
const TEST_ENTRY = '192.0.2.1';

type TargetRow = typeof cloudflareTargets.$inferSelect;
type Wanted = { sources: CloudflareEntry['sources']; endsAt: number | null };

// One at a time, whatever asks: Cloudflare takes a single list change per account
let queue: Promise<unknown> = Promise.resolve();
export function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const turn = queue.then(run, run);
  queue = turn.catch(() => {});
  return turn;
}

const ignoreKept = new Map<number, { at: number; entries: string[] }>();
export const forgetIgnored = () => ignoreKept.clear();

async function ignoredOn(app: FastifyInstance, host: typeof hosts.$inferSelect) {
  const kept = ignoreKept.get(host.id);
  if (kept && Date.now() - kept.at < IGNORE_KEPT_MS) return kept.entries;
  const entries = (await ignoreOverview(app.connect(host), '127.0.0.1')).entries.map((e) => e.entry);
  ignoreKept.set(host.id, { at: Date.now(), entries });
  return entries;
}

// The targets Cloudflare asked to slow down: since when, and the next try. Lost on a restart, which tries at once
const waits = new Map<number, { since: number; until: number; delay: number; told: boolean }>();
export const forgetWaits = () => waits.clear();
const mustWait = (id: number) => Date.now() < (waits.get(id)?.until ?? 0);
export const waitsForLong = (id: number) => Date.now() - (waits.get(id)?.since ?? Date.now()) >= WAIT_LONG_MS;

function waitFor(id: number, retryAfterMs: number) {
  const before = waits.get(id);
  const delay = Math.min(WAIT_MAX_MS, Math.max(retryAfterMs, before ? before.delay * 2 : WAIT_FIRST_MS));
  const wait = { since: before?.since ?? Date.now(), until: Date.now() + delay, delay, told: before?.told ?? false };
  waits.set(id, wait);
  return wait;
}

// A ban ending within a minute counts as ended: the next round would come too late
const hasEnded = (endsAt: number | null) => endsAt !== null && endsAt <= Date.now() / 1000 + 60;

const laterEnd = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.max(a, b));

type Ban = { hostId: number; jail: string; ip: string; at: number; endsAt: number | null };

// The running bans of the chosen jails, newest first, what those instances never ban, the ones
// that did not answer and the ones with more bans than were read
async function readSources(app: FastifyInstance, target: TargetRow) {
  const silent: number[] = [];
  const capped: number[] = [];
  const ignored: string[] = [];
  const bans: Ban[] = [];
  for (const { hostId, jails } of target.sources) {
    const host = app.db.select().from(hosts).where(eq(hosts.id, hostId)).get();
    // Removed from BanviewR: its blocks go
    if (!host) continue;
    try {
      const [running, allowed] = await Promise.all([app.connect(host).activeBans(jails), ignoredOn(app, host)]);
      if (running.length >= ACTIVE_BANS_MAX) capped.push(hostId);
      ignored.push(...allowed);
      for (const { ip, jail, bannedAt, bantime } of running.filter((b) => jails.includes(b.jail))) {
        const at = Math.floor(Date.parse(bannedAt) / 1000);
        bans.push({ hostId, jail, ip, at, endsAt: bantime < 0 ? null : at + bantime });
      }
    } catch {
      silent.push(hostId);
    }
  }
  return { bans: bans.sort((a, b) => b.at - a.at), ignored, silent, capped };
}

// What should be blocked, newest ban first: one entry per address, with every jail banning it
async function wantedOf(app: FastifyInstance, target: TargetRow, client: CloudflareClient) {
  const { bans, ignored, silent, capped } = await readSources(app, target);
  const guarded = guardedRanges([...ignored, ...signedInIps(app.db)]);
  const wanted = new Map<string, Wanted>();
  const skipped = new Set<string>();
  for (const { hostId, jail, ip, endsAt } of bans) {
    const checked = checkEntry(ip, guarded);
    // safeRangeOf: Cloudflare itself, public DNS, search engines
    if ('problem' in checked || safeRangeOf(ip) || !client.takes(checked.entry)) {
      skipped.add(ip);
      continue;
    }
    const before = wanted.get(checked.entry);
    wanted.set(checked.entry, {
      sources: [...(before?.sources ?? []), { hostId, jail, ip }],
      endsAt: before ? laterEnd(before.endsAt, endsAt) : endsAt,
    });
  }
  return { wanted, skipped: skipped.size, silent, capped, guarded };
}

const getTarget = (db: Db, id: number) => db.select().from(cloudflareTargets).where(eq(cloudflareTargets.id, id)).get();
const entriesOf = (db: Db, id: number) =>
  db.select().from(cloudflareEntries).where(eq(cloudflareEntries.targetId, id)).all();

function saveEntries(db: Db, targetId: number, held: Map<string, Wanted>) {
  const before = new Map(entriesOf(db, targetId).map((e) => [e.entry, e]));
  db.transaction((tx) => {
    for (const [entry, row] of before) {
      if (!held.has(entry)) tx.delete(cloudflareEntries).where(eq(cloudflareEntries.id, row.id)).run();
    }
    for (const [entry, value] of held) {
      const row = before.get(entry);
      const { sources, endsAt } = value;
      if (!row) tx.insert(cloudflareEntries).values({ targetId, entry, sources, endsAt }).run();
      else if (row.endsAt !== value.endsAt || JSON.stringify(row.sources) !== JSON.stringify(value.sources))
        tx.update(cloudflareEntries).set({ sources, endsAt }).where(eq(cloudflareEntries.id, row.id)).run();
    }
  });
}

type Outcome = { state: CloudflareState; detail: string };
function saveOutcome(db: Db, target: TargetRow, { state, detail }: Outcome, more: Partial<TargetRow> = {}) {
  db.update(cloudflareTargets)
    .set({ state, lastSyncAt: new Date(), lastError: state === 'error' ? detail : '', ...more })
    .where(eq(cloudflareTargets.id, target.id))
    .run();
  // Once per change, and nothing for a first round that works nor for a short wait
  if (
    state === target.state ||
    state === 'never' ||
    state === 'waiting' ||
    (target.state === 'waiting' && state === 'ok') ||
    (state === 'ok' && target.state === 'never')
  )
    return;
  notifyCloudflare(db, target.name, state, detail);
}

type Known = Map<string, typeof cloudflareEntries.$inferSelect>;

// An instance that does not answer proves nothing: what it had blocked stays until its ban ends,
// unless now allowed
function keepSilent(
  target: TargetRow,
  { wanted, silent, guarded }: Awaited<ReturnType<typeof wantedOf>>,
  known: Known,
) {
  const stillSent = (s: CloudflareEntry['sources'][number]) =>
    silent.includes(s.hostId) && target.sources.some((from) => from.hostId === s.hostId && from.jails.includes(s.jail));
  for (const [entry, row] of known) {
    if (wanted.has(entry) || hasEnded(row.endsAt) || 'problem' in checkEntry(entry, guarded)) continue;
    const sources = row.sources.filter(stillSent);
    if (sources.length > 0) wanted.set(entry, { sources, endsAt: row.endsAt });
  }
}

// The difference sent: removals first, they make room
async function exchange(
  db: Db,
  target: TargetRow,
  client: CloudflareClient,
  { wanted, known, force }: { wanted: Map<string, Wanted>; known: Known; force: boolean },
): Promise<Outcome & { held: number }> {
  const remote = await client.items();
  const ours = remote.filter((i) => i.ours);
  const stale = ours.filter((i) => !wanted.has(i.entry));
  // The test address, or a ban whose time has come
  const ended = ({ entry }: RemoteItem) => entry === TEST_ENTRY || hasEnded(known.get(entry)?.endsAt ?? null);
  const early = stale.filter((i) => !ended(i)).length;
  const hold = !force && early > HELD_MIN && early * 2 > ours.length;
  const removed = new Set(await client.remove(hold ? stale.filter(ended) : stale));

  const capacity = await client.capacity(remote);
  const left = ours.filter((i) => !removed.has(i.entry));
  const room = Math.max(0, capacity - left.length);
  const there = new Set(remote.map((i) => i.entry));
  const missing = [...wanted].filter(([entry]) => !there.has(entry));
  const added = await client.add(
    missing.slice(0, room).map(([entry, { sources }]) => ({ entry, comment: `${target.tag} ${sources[0]?.jail}` })),
  );

  const blocked = new Map<string, Wanted>();
  for (const entry of [...left.map((i) => i.entry), ...added]) {
    blocked.set(entry, wanted.get(entry) ?? known.get(entry) ?? { sources: [], endsAt: null });
  }
  saveEntries(db, target.id, blocked);
  if (hold) {
    return { state: 'held', held: early, detail: `${early} blocks would be removed at once, confirm it first` };
  }
  if (blocked.size >= capacity * FULL_SHARE || missing.length > room) {
    return { state: 'full', held: 0, detail: `${blocked.size} blocks out of ${capacity}` };
  }
  return { state: 'ok', held: 0, detail: '' };
}

// Paused: nothing new goes, but a ban that ended still leaves Cloudflare
async function releaseEnded(db: Db, target: TargetRow, client: CloudflareClient) {
  const known = entriesOf(db, target.id);
  const ended = new Set(known.filter((e) => hasEnded(e.endsAt)).map((e) => e.entry));
  if (ended.size === 0) return;
  const due = (await client.items()).filter((i) => i.ours && ended.has(i.entry));
  const removed = new Set(await client.remove(due));
  // What failed to go is tried again next round, what was no longer there is forgotten
  const left = new Set(due.map((i) => i.entry).filter((entry) => !removed.has(entry)));
  const kept = known.filter((e) => !ended.has(e.entry) || left.has(e.entry));
  saveEntries(db, target.id, new Map(kept.map((e) => [e.entry, e])));
}

// force: a person asked for the removals (a jail taken off, the held ones confirmed)
async function syncNow(app: FastifyInstance, id: number, force: boolean) {
  const { db } = app;
  const target = getTarget(db, id);
  if (!target) return;
  const client = cloudflareClient(target);
  try {
    if (!target.enabled) return await releaseEnded(db, target, client);
    const read = await wantedOf(app, target, client);
    const { wanted, skipped, silent, capped } = read;
    const seen = { skipped, silentHosts: silent, cappedHosts: capped };
    const known: Known = new Map(entriesOf(db, id).map((e) => [e.entry, e]));
    keepSilent(target, read, known);
    const same = wanted.size === known.size && [...wanted.keys()].every((entry) => known.has(entry));
    const recent = target.checkedAt !== null && Date.now() - target.checkedAt.getTime() < RECHECK_MS;
    // Nothing to send: Cloudflare is not asked at all
    if (same && recent && target.state !== 'held') {
      saveEntries(db, id, wanted);
      saveOutcome(db, target, { state: target.state, detail: '' }, seen);
      return;
    }
    const { held, ...outcome } = await exchange(db, target, client, { wanted, known, force });
    saveOutcome(db, target, outcome, { ...seen, held, checkedAt: new Date() });
    waits.delete(id);
  } catch (err) {
    if (err instanceof CloudflareBusy) {
      const wait = waitFor(id, err.retryAfterMs);
      app.log.warn({ target: id, retryInS: Math.round(wait.delay / 1000) }, 'Cloudflare asked to slow down');
      saveOutcome(db, target, { state: 'waiting', detail: '' }, { checkedAt: null, lastError: '' });
      if (waitsForLong(id) && !wait.told) {
        wait.told = true;
        notifyCloudflare(db, target.name, 'waiting', 'Cloudflare asks to slow down, new bans wait to be sent');
      }
      return;
    }
    waits.delete(id);
    if (!(err instanceof AppError)) app.log.error({ err, target: id }, 'Cloudflare sync failed');
    const detail = err instanceof AppError ? err.message : 'Internal error';
    // Part of the change may have gone through: read Cloudflare again next time
    saveOutcome(db, target, { state: 'error', detail }, { checkedAt: null });
  }
}

export const syncTarget = (app: FastifyInstance, id: number, force = false) => inTurn(() => syncNow(app, id, force));

// The whole way and back with an address no one has: the token can read, add and remove
export const testTarget = (target: TargetRow) =>
  inTurn(async () => {
    const client = cloudflareClient(target);
    const find = async () => (await client.items()).filter((i) => i.ours && i.entry === TEST_ENTRY);
    await client.add([{ entry: TEST_ENTRY, comment: `${target.tag} test` }]);
    const sent = await find();
    if (sent.length === 0)
      throw new AppError('UNAVAILABLE', 'Cloudflare: the test address was not found after sending');
    await client.remove(sent);
  });

// Everything BanviewR put there taken back, nothing else
export const withdrawTarget = (target: TargetRow) =>
  inTurn(async () => {
    const client = cloudflareClient(target);
    // Access rules go by batches
    for (;;) {
      const ours = (await client.items()).filter((i) => i.ours);
      if (ours.length === 0) return;
      await client.remove(ours);
      if (target.method === 'list') return;
    }
  });

export function startCloudflareSync(app: FastifyInstance) {
  if (app.readOnly) return;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  async function round() {
    for (const { id } of app.db.select({ id: cloudflareTargets.id }).from(cloudflareTargets).all()) {
      if (stopped) return;
      if (mustWait(id)) continue;
      await syncTarget(app, id).catch((err) => app.log.error({ err }, 'Cloudflare sync failed'));
    }
    if (!stopped) timer = setTimeout(round, SYNC_MS);
  }
  app.addHook('onReady', (done) => {
    // Agents need a moment to connect
    timer = setTimeout(round, SYNC_MS);
    done();
  });
  app.addHook('onClose', (_instance, done) => {
    stopped = true;
    clearTimeout(timer);
    done();
  });
}
