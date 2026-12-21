import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { BLOCKLIST_PRESETS, type BlocklistRow } from '../shared/blocklists.ts';
import { SAFE_RANGES } from '../shared/safeRanges.ts';
import { checkEntry, guardedRanges } from './blocklistGuards.ts';
import { config } from './config.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import { toIso } from './dates.ts';
import type { Db } from './db/index.ts';
import { getHost } from './db/queries.ts';
import { blocklistEntries, blocklists } from './db/schema.ts';
import { AppError } from './errors.ts';
import { ipRange } from './ipRange.ts';
import { signedInIps } from './jailOps.ts';
import { ignoreOverview } from './jailSettings.ts';

type Blocklist = typeof blocklists.$inferSelect;

const REFRESH_MS = 6 * 3600_000;
const RECHECK_MS = 5 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_BYTES = 50 * 1024 * 1024;
// Past this a set is slow to load, and the list is likely not what was meant
export const MAX_ENTRIES = 500_000;
export const setName = (id: number) => `bvr-bl-${id}`;

const HIDDEN = '***';
// A long run of letters and digits, dashes left out (UUID): a key put in the path
const looksLikeKey = (segment: string) => /\d/.test(segment) && /[a-z0-9]{16}/i.test(segment.replace(/[-_]/g, ''));

// A list's address may hold the key of a paid feed. It leaves the server without its login, its
// parameters' values and what looks like a key in its path: too much hidden rather than too little.
export function maskListUrl(raw: string) {
  if (!raw || BLOCKLIST_PRESETS.some((p) => p.url === raw)) return raw;
  if (!URL.canParse(raw)) return HIDDEN;
  const url = new URL(raw);
  const login = url.username || url.password ? `${HIDDEN}@` : '';
  const path = url.pathname
    .split('/')
    .map((s) => (looksLikeKey(s) ? HIDDEN : s))
    .join('/');
  // "?key" alone: the name may be the key itself
  const params = url.search
    .slice(1)
    .split('&')
    .filter(Boolean)
    .map((p) => (p.includes('=') ? `${p.slice(0, p.indexOf('='))}=${HIDDEN}` : HIDDEN));
  const query = params.length ? `?${params.join('&')}` : '';
  return `${url.protocol}//${login}${url.host}${path}${query}${url.hash ? `#${HIDDEN}` : ''}`;
}

// The set as the instance's firewall names it: an agent keeps its lists as bvr-ag-<id>
export const toBlocklistRow = (b: Blocklist, onAgent = false): BlocklistRow => ({
  id: b.id,
  name: b.name,
  kind: b.kind,
  url: maskListUrl(b.url),
  enabled: b.enabled,
  direction: b.direction,
  set: onAgent ? `bvr-ag-${b.id}` : setName(b.id),
  loadedAt: toIso(b.loadedAt),
  entries: b.entries,
  entries6: b.entries6,
  skipped: b.skipped,
  lastError: b.lastError,
  copyAt: b.kind === 'url' ? toIso(copyAt(b.id)) : null,
});

// The first word of a line that is an address or a network: lists put comments, names or
// counts next to it (Spamhaus: "192.0.2.0/24 ; SBL123")
function firstAddress(line: string) {
  for (const word of line.split(/[\s,;|]+/)) {
    // The longest IPv6 network written out is 49 characters
    if (word && word.length <= 64 && ipRange(word)) return word;
  }
  return null;
}

// Keeps the IPv4 and IPv6 addresses and networks of a downloaded list. Leaves out what would cut
// off the LAN, the machine itself or a signed-in user, and networks too wide to be meant.
export function parseBlocklist(text: string, protectedIps: string[]) {
  const guarded = guardedRanges(protectedIps);
  const entries = new Set<string>();
  let skipped = 0;
  for (const line of text.split('\n')) {
    // Comments start at # or ;, cut without a regex (a line of many # would make one slow)
    const cut = line.search(/[#;]/);
    const found = firstAddress(cut === -1 ? line : line.slice(0, cut));
    if (!found) continue;
    const checked = checkEntry(found, guarded);
    if ('problem' in checked) skipped++;
    else entries.add(checked.entry);
  }
  const list = [...entries];
  return { entries: list, entries6: list.filter((e) => e.includes(':')).length, skipped };
}

// The only data sent is the request itself: the list's site sees this server's address
async function download(url: string) {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch {
    throw new AppError('UNAVAILABLE', 'Download failed');
  }
  if (!res.ok || !res.body) throw new AppError('UNAVAILABLE', `The list answered HTTP ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new AppError('UNAVAILABLE', 'The list is larger than 50 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const manualSource = (db: Db, id: number) =>
  db
    .select({ entry: blocklistEntries.entry })
    .from(blocklistEntries)
    .where(eq(blocklistEntries.blocklistId, id))
    .orderBy(blocklistEntries.id)
    .all()
    .map((e) => e.entry)
    .join('\n');

// The last download of each list, kept on disk: a restart loads it without the network (the
// kernel forgets the sets on reboot) and does not ask the list's site again before it is due
const copyDir = () => resolve(config.dataDir, 'blocklists');
// A list id only, and a path that stays in the folder whatever the caller passed
function copyFile(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError('VALIDATION', 'Invalid list id');
  const file = resolve(copyDir(), `bl-${id}.txt.gz`);
  if (!file.startsWith(`${copyDir()}${sep}`)) throw new AppError('VALIDATION', 'Invalid list id');
  return file;
}

export function copyAt(id: number) {
  try {
    return statSync(copyFile(id)).mtime;
  } catch {
    return null;
  }
}

// Written aside then renamed; wx: created here, never through a link left in its place
function saveCopy(id: number, text: string) {
  mkdirSync(copyDir(), { recursive: true, mode: 0o700 });
  chmodSync(copyDir(), 0o700);
  const temp = `${copyFile(id)}.tmp`;
  rmSync(temp, { force: true });
  writeFileSync(temp, gzipSync(text), { mode: 0o600, flag: 'wx' });
  renameSync(temp, copyFile(id));
}

// Read back with the download's size cap: a copy swapped on disk cannot unpack into gigabytes
// null when there is none or it cannot be read: the site is asked instead
function readCopy(id: number) {
  const at = copyAt(id);
  if (!at) return null;
  try {
    return { text: gunzipSync(readFileSync(copyFile(id)), { maxOutputLength: MAX_BYTES }).toString('utf8'), at };
  } catch {
    return null;
  }
}

export function removeCopy(id: number) {
  rmSync(copyFile(id), { force: true });
}

const loading = new Set<number>();
// Turning a list off while it loads would see its rule come back
export const isLoading = (id: number) => loading.has(id);

// download: from the list's site (turned on, refreshed by hand or every 6 hours).
// start: the local copy when it is recent, otherwise the site, falling back to the copy.
export type LoadSource = 'download' | 'start';

// What a list someone else writes must not block: the addresses the jails never ban (a name among
// them is left out, as fail2ban resolves it itself), and the published ranges that break the site or
// the machine when blocked (Cloudflare in front of it, public DNS, search engines)
const SAFE = Object.values(SAFE_RANGES).flatMap((s) => s.ranges);
async function neverBlocked(connector: Fail2banConnector) {
  // fail2ban not answering must not stop a list from loading: the published ranges still apply
  const allowed = await ignoreOverview(connector, '127.0.0.1').then(
    (o) => o.entries.map((e) => e.entry),
    () => [],
  );
  return [...SAFE, ...allowed];
}

// Fetches the list and swaps it into the firewall. The outcome is kept on the row either way.
export async function loadBlocklist(
  db: Db,
  connector: Fail2banConnector,
  list: Blocklist,
  protectedIps: string[],
  from: LoadSource = 'download',
) {
  if (loading.has(list.id)) throw new AppError('CONFLICT', 'This list is already loading');
  loading.add(list.id);
  const save = (fields: Partial<Blocklist>) =>
    db.update(blocklists).set(fields).where(eq(blocklists.id, list.id)).returning().get();
  try {
    let source: string;
    let note: string | null = null;
    if (list.kind === 'manual') {
      // Rebuilt from its entries, checked again: someone may have signed in from one since
      source = manualSource(db, list.id);
    } else {
      const copy = from === 'start' ? readCopy(list.id) : null;
      if (copy && Date.now() - copy.at.getTime() < REFRESH_MS) {
        source = copy.text;
      } else {
        try {
          source = await download(list.url);
          try {
            saveCopy(list.id, source);
          } catch {
            // The list still loads; the next start downloads it again
            note = 'Local copy not saved';
          }
        } catch (err) {
          if (!copy) throw err;
          source = copy.text;
          const why = err instanceof AppError ? err.message : 'Download failed';
          note = `${why}: loaded the local copy of ${copy.at.toISOString()}`;
        }
      }
    }
    // A manual list holds what a person chose, one address at a time: only downloaded ones are filtered
    const kept = list.kind === 'url' ? await neverBlocked(connector) : [];
    const { entries, entries6, skipped } = parseBlocklist(source, [...protectedIps, ...kept]);
    if (!entries.length && list.kind === 'url') {
      throw new AppError('UNAVAILABLE', 'No IPv4 or IPv6 address or network found in the list');
    }
    if (entries.length > MAX_ENTRIES) throw new AppError('UNAVAILABLE', `More than ${MAX_ENTRIES} entries`);
    const loaded = await connector.loadBlocklist(setName(list.id), entries, list.direction);
    const { ipv6Error, refused = 0, refused6 = 0 } = loaded;
    // An IPv6 part left out does not count as loaded, nor what an agent refused on its machine
    const loaded6 = ipv6Error ? 0 : entries6 - refused6;
    const loaded4 = entries.length - entries6 - refused;
    const agentNote = refused + refused6 ? `${refused + refused6} entries protected on the agent's machine` : null;
    return save({
      loadedAt: new Date(),
      entries: loaded4 + loaded6,
      entries6: loaded6,
      skipped: skipped + refused + entries6 - loaded6,
      lastError: [note, agentNote, ipv6Error].filter(Boolean).join('. '),
    }) as Blocklist;
  } catch (err) {
    save({ lastError: err instanceof AppError ? err.message : 'Internal error' });
    throw err;
  } finally {
    loading.delete(list.id);
  }
}

const NOT_IN_FORCE = 'Not in force in the firewall: ';
export type Recheck = 'ok' | 'restored' | 'reloaded' | 'failed';
// A firewall reloaded behind us (Docker, iptables-restore, ufw) loses the rules of a loaded list,
// which then blocks nothing while the page still says loaded: looked at often, put back at once
export async function recheckBlocklist(
  db: Db,
  connector: Fail2banConnector,
  list: Blocklist,
  protectedIps: string[],
): Promise<Recheck> {
  // A load in progress writes the rules itself
  if (loading.has(list.id)) return 'ok';
  const save = (lastError: string) => db.update(blocklists).set({ lastError }).where(eq(blocklists.id, list.id)).run();
  try {
    const rules = await connector.setBlocklistDirection(setName(list.id), list.direction);
    // One set per family the list holds addresses of: one missing means its content is gone too
    const expected = Number(list.entries > list.entries6) + Number(list.entries6 > 0);
    if (rules && rules.families < expected) {
      // Turned off or deleted meanwhile: its set is gone on purpose
      if (!db.select().from(blocklists).where(eq(blocklists.id, list.id)).get()?.enabled) return 'ok';
      await loadBlocklist(db, connector, list, protectedIps, 'start');
      return 'reloaded';
    }
    // What a load noted (IPv6 left out, local copy used) stays: only our own alert goes
    if (list.lastError?.startsWith(NOT_IN_FORCE)) save('');
    return rules?.restored ? 'restored' : 'ok';
  } catch (err) {
    save(`${NOT_IN_FORCE}${err instanceof AppError ? err.message : 'internal error'}`.slice(0, 500));
    return 'failed';
  }
}

// One round over the lists in force: cheap (a few iptables -C each), so it runs every 5 minutes
export async function recheckBlocklists(app: FastifyInstance) {
  const seen: Record<Recheck, number> = { ok: 0, restored: 0, reloaded: 0, failed: 0 };
  for (const { id } of app.db.select().from(blocklists).where(eq(blocklists.enabled, true)).all()) {
    // Read again: a list turned off while the previous one was checked must stay off
    const list = app.db.select().from(blocklists).where(eq(blocklists.id, id)).get();
    // Never loaded: the 6 hours round tries its download again
    if (!list?.enabled || !list.loadedAt) continue;
    const row = getHost(app.db, list.hostId);
    // An agent away gets its lists when it comes back (resumeAgent)
    if (row.mode === 'agent' && !app.agents.online(row.id)) continue;
    const outcome = await recheckBlocklist(app.db, app.connect(row), list, signedInIps(app.db));
    seen[outcome]++;
    if (outcome !== 'ok') app.log.warn({ blocklist: list.id, hostId: list.hostId, outcome }, 'Blocklist rules checked');
  }
  return seen;
}

// Enabled lists come back at start (the kernel loses them on reboot): from the local copy when it
// is recent, so a start without network still restores them, then every 6 hours from their site
// An agent back (restarted, machine rebooted, network cut): its firewall may have lost the lists,
// and the ones deleted or turned off here meanwhile are still there
export async function resumeAgentBlocklists(app: FastifyInstance, hostId: number) {
  const host = getHost(app.db, hostId);
  const connector = app.connect(host);
  connector.assertBlocklists();
  const lists = app.db
    .select()
    .from(blocklists)
    .where(and(eq(blocklists.hostId, hostId), eq(blocklists.enabled, true)))
    .all();
  const { dropped } = await app.agents.call(hostId, 'blocklistKeep', [lists.map((l) => setName(l.id))]);
  if (dropped) app.log.info({ hostId, dropped }, 'Blocklists removed from the agent');
  for (const list of lists) {
    try {
      await loadBlocklist(app.db, connector, list, signedInIps(app.db), 'start');
    } catch (err) {
      app.log.warn({ blocklist: list.id, err }, 'Blocklist not loaded on the agent');
    }
  }
}

export function startBlocklistRefresh(app: FastifyInstance) {
  // Loading a list writes the firewall: nothing to refresh while read-only
  if (app.readOnly) {
    app.log.info('Read-only: blocklists are not loaded');
    return;
  }
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  async function round(from: LoadSource) {
    for (const { id } of app.db.select().from(blocklists).where(eq(blocklists.enabled, true)).all()) {
      // Read again: a list turned off while the previous one loaded must stay off
      const list = app.db.select().from(blocklists).where(eq(blocklists.id, id)).get();
      if (!list?.enabled) continue;
      try {
        const row = getHost(app.db, list.hostId);
        // An agent away gets its lists when it comes back (resumeAgent)
        if (row.mode === 'agent' && !app.agents.online(row.id)) continue;
        const host = app.connect(row);
        const loaded = await loadBlocklist(app.db, host, list, signedInIps(app.db), from);
        app.log.info({ blocklist: list.id, entries: loaded.entries }, 'Blocklist loaded');
      } catch (err) {
        if (!stopped) app.log.warn({ blocklist: id, err }, 'Blocklist refresh failed');
      }
    }
    if (!stopped) timer = setTimeout(() => void round('download'), REFRESH_MS);
  }
  app.agents.onConnect((hostId) => {
    // An agent without AGENT_BLOCKLISTS has nothing to keep up
    resumeAgentBlocklists(app, hostId).catch((err) => {
      if (!(err instanceof AppError && err.code === 'FORBIDDEN'))
        app.log.warn({ hostId, err }, 'Agent lists not resumed');
    });
  });
  let checking = false;
  const recheck = setInterval(() => {
    // A slow agent must not let rounds pile up
    if (checking) return;
    checking = true;
    recheckBlocklists(app)
      .catch((err) => app.log.warn({ err }, 'Blocklist rules not checked'))
      .finally(() => {
        checking = false;
      });
  }, RECHECK_MS);
  recheck.unref();
  app.addHook('onReady', async () => {
    void round('start');
  });
  app.addHook('onClose', async () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(recheck);
  });
}
