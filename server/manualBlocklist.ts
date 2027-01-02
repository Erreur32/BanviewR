import { and, count, desc, eq, inArray, like, lte, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  type EntryProblem,
  type HoldingResult,
  MANUAL_MAX,
  type ManualAddResult,
  type ManualEntryRow,
} from '../shared/blocklists.ts';
import { audited, type Caller, recordAudit } from './audit.ts';
import { checkEntry, guardedRanges } from './blocklistGuards.ts';
import { setName } from './blocklists.ts';
import type { ConnectorFactory, Fail2banConnector } from './connectors/connector.ts';
import { toIso } from './dates.ts';
import type { Db } from './db/index.ts';
import { getHost } from './db/queries.ts';
import { blocklistEntries, blocklists } from './db/schema.ts';
import { AppError } from './errors.ts';
import { type IpRange, ipRange, isWide, overlaps } from './ipRange.ts';
import { signedInIps } from './jailOps.ts';

// The instance's own list, filled by hand (web, API, or MCP once a person approved it).
// The database is the truth: the firewall set is rebuilt from it on start and kept in step on each change.

const TOKENS_MAX = 10_000;
const REFUSED_SHOWN = 100;
// SQLite caps the parameters of one statement
const INSERT_CHUNK = 500;
export const MANUAL_NAME = 'Manual list';

type Entry = typeof blocklistEntries.$inferSelect;

export const toManualEntryRow = (e: Entry): ManualEntryRow => ({
  id: e.id,
  entry: e.entry,
  comment: e.comment,
  addedBy: e.addedBy,
  createdAt: e.createdAt.toISOString(),
  expiresAt: toIso(e.expiresAt),
});

export function findManualList(db: Db, hostId: number) {
  return db
    .select()
    .from(blocklists)
    .where(and(eq(blocklists.hostId, hostId), eq(blocklists.kind, 'manual')))
    .get();
}

// Made on the first entry, on: adding an address means wanting it blocked
function manualList(db: Db, hostId: number) {
  return (
    findManualList(db, hostId) ??
    db
      .insert(blocklists)
      .values({ hostId, kind: 'manual', name: MANUAL_NAME, url: '', enabled: true })
      .returning()
      .get()
  );
}

// The firewall is changed on the instance's own machine: not through an agent, for now
function recount(db: Db, id: number) {
  const mine = eq(blocklistEntries.blocklistId, id);
  const n = db.select({ n: count() }).from(blocklistEntries).where(mine).get()?.n ?? 0;
  // Entries are kept as the firewall writes them: only IPv6 holds a colon
  const ipv6 = like(blocklistEntries.entry, '%:%');
  const n6 = db.select({ n: count() }).from(blocklistEntries).where(and(mine, ipv6)).get()?.n ?? 0;
  db.update(blocklists).set({ entries: n, entries6: n6 }).where(eq(blocklists.id, id)).run();
}

// Pasted text: one entry per line, or separated by spaces, commas or semicolons; # starts a comment
// (cut at the first #, no regex: a line of many # would make one slow)
const tokens = (text: string) =>
  text
    .split('\n')
    .flatMap((line) => {
      const hash = line.indexOf('#');
      return (hash === -1 ? line : line.slice(0, hash)).split(/[\s,;]+/);
    })
    .filter(Boolean);

// The protected addresses are the same as for downloaded lists, plus the caller's own
export function checkManualTarget(db: Db, caller: Caller, target: string) {
  return checkFor(caller, target, guardedRanges([...signedInIps(db), caller.ip]));
}

// A token, which no person watches, is held to narrower networks
function checkFor(caller: Caller, text: string, guarded: IpRange[]): ReturnType<typeof checkEntry> {
  const checked = checkEntry(text, guarded);
  if (caller.principal?.kind !== 'token' || 'problem' in checked) return checked;
  const range = ipRange(checked.entry);
  return !range || isWide(range) ? { problem: 'tooWide' } : checked;
}

export const problemText: Record<EntryProblem, string> = {
  invalid: 'Not an IPv4 or IPv6 address or network',
  tooWide: 'Networks wider than /8 (IPv4) or /20 (IPv6) are refused, /16 or /32 for an API token',
  protected: 'A private or local range, your own address or a signed-in user',
  full: `The manual list holds ${MANUAL_MAX} entries at most`,
};

// Firewall first, then the database: a refused change leaves nothing behind
export async function addManualEntries(
  db: Db,
  host: Fail2banConnector,
  caller: Caller,
  hostId: number,
  text: string,
  options: AddOptions,
): Promise<ManualAddResult> {
  const candidates = tokens(text);
  if (candidates.length > TOKENS_MAX) throw new AppError('VALIDATION', `At most ${TOKENS_MAX} entries at once`);
  return addManualCandidates(db, host, caller, hostId, candidates, options);
}

type AddOptions = { comment: string | null; expiresInDays: number | null };

// The entries of another set, already split: each one is checked as if typed by hand
export async function addManualCandidates(
  db: Db,
  host: Fail2banConnector,
  caller: Caller,
  hostId: number,
  candidates: string[],
  { comment, expiresInDays }: AddOptions,
): Promise<ManualAddResult> {
  host.assertBlocklists();
  const guarded = guardedRanges([...signedInIps(db), caller.ip]);
  const refused: { entry: string; problem: EntryProblem }[] = [];
  const fresh = new Set<string>();
  for (const candidate of candidates) {
    const checked = checkFor(caller, candidate, guarded);
    if ('problem' in checked) refused.push({ entry: candidate.slice(0, 64), problem: checked.problem });
    else fresh.add(checked.entry);
  }

  const list = manualList(db, hostId);
  const known = new Set<string>();
  const wanted = [...fresh];
  for (let i = 0; i < wanted.length; i += INSERT_CHUNK) {
    const chunk = wanted.slice(i, i + INSERT_CHUNK);
    for (const { entry } of db
      .select({ entry: blocklistEntries.entry })
      .from(blocklistEntries)
      .where(and(eq(blocklistEntries.blocklistId, list.id), inArray(blocklistEntries.entry, chunk)))
      .all())
      known.add(entry);
  }
  let added = wanted.filter((e) => !known.has(e));
  const room = MANUAL_MAX - list.entries;
  if (added.length > room) {
    for (const entry of added.slice(Math.max(0, room))) refused.push({ entry, problem: 'full' });
    added = added.slice(0, Math.max(0, room));
  }

  if (added.length > 0) {
    const target = added.length === 1 ? (added[0] as string) : `${added.length} entries`;
    const detail = [list.name, comment].filter(Boolean).join(': ');
    await audited(db, caller, { action: 'blocklist.add', hostId, target, detail }, async () => {
      if (list.enabled) await host.addToBlocklist(setName(list.id), added, list.direction);
      const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * 86400_000) : null;
      const addedBy = caller.principal?.name ?? 'system';
      for (let i = 0; i < added.length; i += INSERT_CHUNK) {
        const rows = added
          .slice(i, i + INSERT_CHUNK)
          .map((entry) => ({ blocklistId: list.id, entry, comment, addedBy, expiresAt }));
        db.insert(blocklistEntries).values(rows).run();
      }
      recount(db, list.id);
    });
  }
  return {
    added: added.length,
    already: known.size,
    refused: refused.slice(0, REFUSED_SHOWN),
    refusedTotal: refused.length,
  };
}

export async function removeManualEntry(db: Db, host: Fail2banConnector, caller: Caller, hostId: number, id: number) {
  host.assertBlocklists();
  const list = findManualList(db, hostId);
  const row =
    list &&
    db
      .select()
      .from(blocklistEntries)
      .where(and(eq(blocklistEntries.id, id), eq(blocklistEntries.blocklistId, list.id)))
      .get();
  if (!list || !row) throw new AppError('NOT_FOUND', 'Entry not found');
  await audited(db, caller, { action: 'blocklist.remove', hostId, target: row.entry, detail: list.name }, async () => {
    if (list.enabled) await host.removeFromBlocklist(setName(list.id), [row.entry]);
    db.delete(blocklistEntries).where(eq(blocklistEntries.id, id)).run();
    recount(db, list.id);
  });
}

// Newest first; the search matches the entry or the comment
export function manualEntries(db: Db, hostId: number, search: string, limit = 500) {
  const list = findManualList(db, hostId);
  if (!list) return { list: null, entries: [], total: 0 };
  // % and _ stay wildcards: harmless in a search
  const pattern = `%${search}%`;
  const where = and(
    eq(blocklistEntries.blocklistId, list.id),
    search ? or(like(blocklistEntries.entry, pattern), like(blocklistEntries.comment, pattern)) : undefined,
  );
  const total = db.select({ n: count() }).from(blocklistEntries).where(where).get()?.n ?? 0;
  const entries = db.select().from(blocklistEntries).where(where).orderBy(desc(blocklistEntries.id)).limit(limit).all();
  return { list, entries: entries.map(toManualEntryRow), total };
}

// Asked of the firewall for the lists that are on, so a list that failed to load says no.
// The manual entries covering the address come from the database, to remove them from there.
export async function listsHolding(
  db: Db,
  host: Fail2banConnector,
  hostId: number,
  ip: string,
): Promise<HoldingResult> {
  const lists = db
    .select()
    .from(blocklists)
    .where(and(eq(blocklists.hostId, hostId), eq(blocklists.enabled, true)))
    .all();
  const held = lists.length
    ? await host.blocklistsHolding(
        lists.map((l) => setName(l.id)),
        ip,
      )
    : [];
  const point = ipRange(ip);
  const manual = findManualList(db, hostId);
  const entries =
    manual && point
      ? db
          .select()
          .from(blocklistEntries)
          .where(eq(blocklistEntries.blocklistId, manual.id))
          .all()
          .filter((e) => {
            const range = ipRange(e.entry);
            return range !== null && overlaps(range, point);
          })
      : [];
  return {
    lists: lists.filter((l) => held.includes(setName(l.id))).map((l) => ({ id: l.id, name: l.name, kind: l.kind })),
    entries: entries.map(toManualEntryRow),
  };
}

// Entries past their date leave the firewall and the database. A list whose machine does not
// answer keeps them, to try again next round.
export async function expireManualEntries(db: Db, connect: ConnectorFactory) {
  const due = db
    .select({ entry: blocklistEntries, list: blocklists })
    .from(blocklistEntries)
    .innerJoin(blocklists, eq(blocklistEntries.blocklistId, blocklists.id))
    .where(lte(blocklistEntries.expiresAt, new Date()))
    .all();
  const byList = new Map<number, typeof due>();
  for (const d of due) byList.set(d.list.id, [...(byList.get(d.list.id) ?? []), d]);
  for (const rows of byList.values()) {
    const list = (rows[0] as (typeof rows)[number]).list;
    const entries = rows.map((r) => r.entry.entry);
    const target = entries.length === 1 ? (entries[0] as string) : `${entries.length} entries`;
    try {
      if (list.enabled) await connect(getHost(db, list.hostId)).removeFromBlocklist(setName(list.id), entries);
      db.delete(blocklistEntries)
        .where(
          inArray(
            blocklistEntries.id,
            rows.map((r) => r.entry.id),
          ),
        )
        .run();
      recount(db, list.id);
      recordAudit(
        db,
        { principal: null, ip: 'system' },
        { action: 'blocklist.expire', ok: true, hostId: list.hostId, target, detail: list.name },
      );
    } catch {
      // logged by the caller's round, tried again next time
    }
  }
}

const EXPIRY_MS = 60_000;

// Checked every minute. Nothing while read-only: the firewall must not change.
export function startManualExpiry(app: FastifyInstance) {
  if (app.readOnly) return;
  let timer: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    timer = setInterval(() => {
      expireManualEntries(app.db, app.connect).catch((err) => app.log.warn({ err }, 'Blocklist expiry failed'));
    }, EXPIRY_MS);
    timer.unref();
  });
  app.addHook('onClose', async () => clearInterval(timer));
}
