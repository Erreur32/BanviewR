import { and, count, desc, eq, gte, inArray, isNull, lt, lte, max, min, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { BanStats, DomainStats, HistoryQuery } from '../shared/fail2ban.ts';
import type { LogLine } from '../shared/logs.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { banEvents, hosts, settings } from './db/schema.ts';
import { countByCountry, countByOrg, countByPlace, type Locate, located, memoized } from './geoip.ts';
import { type NewBan, notifyBans } from './notifications.ts';

const SYNC_MS = 60_000;
const PAGE = 2000;
// Rounds between two whole reads of what fail2ban holds
const WHOLE_EVERY = 60;
// fail2ban writes a ban shortly after it happens, so jails can land slightly out of order.
// Rows read twice are dropped by the unique index.
const OVERLAP_S = 300;
const TOP = 10;
const MAX_THREATS = 100;

// Unix seconds `days` ago, 0 for days = 0 (no limit)
export const daysAgo = (days: number) => (days > 0 ? Math.floor(Date.now() / 1000) - days * 86400 : 0);

type Read = Awaited<ReturnType<Fail2banConnector['bansSince']>>;

// Rows already there get their site once an agent sends it (0.54.0 and later): only where unread
function fillTargets(db: Db, hostId: number, rows: Read) {
  // One transaction: one write to disk for the page, not one per ban
  db.transaction((tx) => {
    for (const row of rows) {
      if (row.domain === undefined) continue;
      tx.update(banEvents)
        .set({ domain: row.domain, path: row.path ?? '' })
        .where(
          and(
            eq(banEvents.hostId, hostId),
            eq(banEvents.jail, row.jail),
            eq(banEvents.ip, row.ip),
            eq(banEvents.bannedAt, row.timeofban),
            isNull(banEvents.domain),
          ),
        )
        .run();
    }
  });
}

const backfillKey = (hostId: number) => `domains.backfilled.${hostId}`;

// Who to tell about new bans, per database: the copy made before an unban imports bans too, and the
// people who asked for notifications must hear of those like of any other
type OnNewBans = (hostId: number, rows: NewBan[]) => void;
const listeners = new WeakMap<Db, OnNewBans>();
export const onNewBans = (db: Db, listener: OnNewBans) => listeners.set(db, listener);

// notBefore: bans older than the retention are not imported, or each round would bring back what the purge removed
// whole: everything fail2ban still holds is read again. A ban carries the time of its log line: a jail
// catching up on a log writes bans dated long before the newest one, which a read from the latest ban misses
export async function syncBans(db: Db, connector: Fail2banConnector, hostId: number, notBefore = 0, whole = false) {
  const onAdded = listeners.get(db);
  const latest = db
    .select({ at: max(banEvents.bannedAt) })
    .from(banEvents)
    .where(eq(banEvents.hostId, hostId))
    .get()?.at;
  let added = 0;
  let readsTargets = false;
  const readFrom = async (since: number, notify: boolean) => {
    for (let offset = 0; ; offset += PAGE) {
      const rows = await connector.bansSince(since, PAGE, offset);
      if (rows.length > 0) {
        readsTargets ||= rows.some((r) => r.domain !== undefined);
        const values = rows.map(({ timeofban, ...ban }) => ({ ...ban, hostId, bannedAt: timeofban }));
        const inserted = db.insert(banEvents).values(values).onConflictDoNothing().returning().all();
        added += inserted.length;
        if (notify && inserted.length > 0) onAdded?.(hostId, inserted);
        fillTargets(db, hostId, rows);
      }
      if (rows.length < PAGE) return;
    }
  };
  await readFrom(Math.max(latest && !whole ? latest - OVERLAP_S : 0, notBefore), true);
  // Once per instance, when it first sends sites: read again what fail2ban still holds, so the
  // bans from before 0.54.0 get theirs. Silent: none of them is new.
  const done = db
    .select()
    .from(settings)
    .where(eq(settings.key, backfillKey(hostId)))
    .get();
  if (readsTargets && !done) {
    await readFrom(notBefore, false);
    db.insert(settings)
      .values({ key: backfillKey(hostId), value: true })
      .onConflictDoNothing()
      .run();
  }
  return added;
}

export const purgeBans = (db: Db, hostId: number, before: number) =>
  db
    .delete(banEvents)
    .where(and(eq(banEvents.hostId, hostId), lt(banEvents.bannedAt, before)))
    .run().changes;

// Stopped with the app. An instance that cannot be read is retried on the next round.
export function startBanSync(app: FastifyInstance, historyDays: number) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let rounds = 0;
  async function round() {
    const cutoff = daysAgo(historyDays);
    // The first round and one an hour
    const whole = rounds++ % WHOLE_EVERY === 0;
    for (const host of app.db.select().from(hosts).all()) {
      if (cutoff > 0) {
        const purged = purgeBans(app.db, host.id, cutoff);
        if (purged > 0) app.log.info({ hostId: host.id, purged }, 'Old bans purged');
      }
      // Catches up on its own once the agent is back
      if (host.mode === 'agent' && !app.agents.online(host.id)) continue;
      try {
        const added = await syncBans(app.db, app.connect(host), host.id, cutoff, whole);
        if (added > 0) app.log.info({ hostId: host.id, added }, 'Bans synced');
      } catch (err) {
        if (!stopped) app.log.warn({ hostId: host.id, err }, 'Ban sync failed');
      }
    }
    if (!stopped) timer = setTimeout(round, SYNC_MS);
  }
  onNewBans(app.db, (hostId, rows) => notifyBans(app.db, app.geo.locate, hostId, rows));
  app.addHook('onReady', async () => {
    void round();
  });
  app.addHook('onClose', async () => {
    stopped = true;
    clearTimeout(timer);
  });
}

// The instances a read covers: one, or several for the global view. With `names`, each jail is
// labelled `<instance>/<jail>`, so two machines' sshd stay apart; rows also carry their instance.
export type HostScope = number | { ids: number[]; names: Map<number, string> };

function scopeOf(scope: HostScope) {
  if (typeof scope === 'number') {
    return { where: eq(banEvents.hostId, scope), label: (_hostId: number, jail: string) => jail, many: false };
  }
  return {
    where: inArray(banEvents.hostId, scope.ids),
    label: (hostId: number, jail: string) => `${scope.names.get(hostId) ?? hostId}/${jail}`,
    many: true,
  };
}

function bansByHost(db: Db, { ids, names }: Exclude<HostScope, number>, since: number) {
  const rows = db
    .select({ hostId: banEvents.hostId, bans: count(), uniqueIps: sql<number>`COUNT(DISTINCT ${banEvents.ip})` })
    .from(banEvents)
    .where(and(inArray(banEvents.hostId, ids), gte(banEvents.bannedAt, since)))
    .groupBy(banEvents.hostId)
    .all();
  return ids.map((hostId) => {
    const row = rows.find((r) => r.hostId === hostId);
    return { hostId, name: names.get(hostId) ?? `#${hostId}`, bans: row?.bans ?? 0, uniqueIps: row?.uniqueIps ?? 0 };
  });
}

// days = 0 covers everything: `since` is then 0, older than any ban
// withSlots false: only the totals and tops, for callers that do not draw hours (a year of them weighs)
export function readBanStats(db: Db, scope: HostScope, days: number, locate: Locate, withSlots = true): BanStats {
  const { where, label, many } = scopeOf(scope);
  const since = daysAgo(days);
  const inPeriod = and(where, gte(banEvents.bannedAt, since));
  const bans = count();
  const failures = sql<number>`SUM(${banEvents.failures})`;
  const slot = sql<number>`${banEvents.bannedAt} / 3600 * 3600`;

  // shortcut: every address of the period in memory for the country counts, fine up to a few
  // hundred thousand; past that, store the country with each ban and group in SQL
  const ipCounts = db
    .select({ ip: banEvents.ip, count: bans })
    .from(banEvents)
    .where(inPeriod)
    .groupBy(banEvents.ip)
    .orderBy(desc(bans))
    .all();
  const lookup = memoized(locate);
  return {
    totalBans: ipCounts.reduce((sum, row) => sum + row.count, 0),
    uniqueIps: ipCounts.length,
    topIps: located(lookup, ipCounts.slice(0, TOP)),
    countries: countByCountry(lookup, ipCounts),
    places: countByPlace(lookup, ipCounts),
    orgs: countByOrg(lookup, ipCounts).slice(0, TOP),
    topJails: db
      .select({ hostId: banEvents.hostId, jail: banEvents.jail, bans, failures })
      .from(banEvents)
      .where(inPeriod)
      .groupBy(banEvents.hostId, banEvents.jail)
      .orderBy(desc(bans))
      .limit(TOP)
      .all()
      .map(({ hostId, jail, ...row }) => ({ jail: label(hostId, jail), ...row, ...(many && { hostId }) })),
    ...(typeof scope === 'object' && { hosts: bansByHost(db, scope, since) }),
    slots: withSlots
      ? db
          .select({ at: slot, hostId: banEvents.hostId, jail: banEvents.jail, bans })
          .from(banEvents)
          .where(inPeriod)
          .groupBy(slot, banEvents.hostId, banEvents.jail)
          .orderBy(slot)
          .all()
          .map(({ hostId, jail, ...row }) => ({ ...row, jail: label(hostId, jail), ...(many && { hostId }) }))
      : [],
    firstBanAt:
      db
        .select({ at: min(banEvents.bannedAt) })
        .from(banEvents)
        .where(where)
        .get()?.at ?? null,
  };
}

// Latest first, one address or all
export function readBanHistory(
  db: Db,
  scope: HostScope,
  { ip, jail, since, before, limit, offset = 0 }: Partial<HistoryQuery> & { limit: number },
  locate: Locate,
) {
  const { where, label, many } = scopeOf(scope);
  const rows = db
    .select()
    .from(banEvents)
    .where(
      and(
        where,
        ip ? eq(banEvents.ip, ip) : undefined,
        jail ? eq(banEvents.jail, jail) : undefined,
        since ? gte(banEvents.bannedAt, Math.ceil(Date.parse(since) / 1000)) : undefined,
        before ? lt(banEvents.bannedAt, Math.ceil(Date.parse(before) / 1000)) : undefined,
      ),
    )
    // The id settles bans of the same second, so that pages never repeat or skip one
    .orderBy(desc(banEvents.bannedAt), desc(banEvents.id))
    .limit(limit + 1)
    .offset(offset)
    .all();
  const bans = rows.slice(0, limit).map(({ hostId, ip, jail, bannedAt, bantime, failures, domain, path }) => ({
    ip,
    jail: label(hostId, jail),
    bannedAt: new Date(bannedAt * 1000).toISOString(),
    bantime,
    failures,
    domain,
    path,
    ...(many && { hostId }),
  }));
  return { bans: located(locate, bans), more: rows.length > limit };
}

// Addresses that came back within the window: one ban alone is routine
export function readThreats(db: Db, scope: HostScope, hours: number, locate: Locate) {
  const { where, label, many } = scopeOf(scope);
  const since = Math.floor(Date.now() / 1000) - hours * 3600;
  const bans = count();
  const lastBan = max(banEvents.bannedAt);
  const firstBan = min(banEvents.bannedAt);
  // One pair per instance and jail, so the labels and the instances can be rebuilt
  const pairs = sql<string>`GROUP_CONCAT(DISTINCT ${banEvents.hostId} || ' ' || ${banEvents.jail})`;
  return db
    .select({ ip: banEvents.ip, bans, pairs, firstBan, lastBan })
    .from(banEvents)
    .where(and(where, gte(banEvents.bannedAt, since)))
    .groupBy(banEvents.ip)
    .having(gte(bans, 2))
    .orderBy(desc(bans))
    .limit(MAX_THREATS)
    .all()
    .map((row) => {
      const split = row.pairs.split(',').map((pair) => {
        const space = pair.indexOf(' ');
        return { hostId: Number(pair.slice(0, space)), jail: pair.slice(space + 1) };
      });
      return {
        ip: row.ip,
        bans: row.bans,
        jails: split.map((p) => label(p.hostId, p.jail)),
        firstBanAt: new Date((row.firstBan ?? 0) * 1000).toISOString(),
        lastBanAt: new Date((row.lastBan ?? 0) * 1000).toISOString(),
        geo: locate(row.ip),
        ...(many && { hostIds: [...new Set(split.map((p) => p.hostId))] }),
      };
    });
}

const TOP_DOMAINS = 20;
const TOP_PATHS = 3;
const TOP_IPS = 5;

export function readDomainStats(db: Db, scope: HostScope, days: number, locate: Locate): DomainStats {
  const { where, label } = scopeOf(scope);
  const inPeriod = and(where, gte(banEvents.bannedAt, daysAgo(days)));
  const named = and(inPeriod, sql`${banEvents.domain} <> ''`);
  const bans = count();
  const ips = sql<number>`COUNT(DISTINCT ${banEvents.ip})`;
  const top = db
    .select({ domain: banEvents.domain, bans, ips, last: max(banEvents.bannedAt) })
    .from(banEvents)
    .where(named)
    .groupBy(banEvents.domain)
    .orderBy(desc(bans))
    .limit(TOP_DOMAINS)
    .all();
  const names = top.map((t) => t.domain ?? '');
  const jails = names.length
    ? db
        .selectDistinct({ domain: banEvents.domain, hostId: banEvents.hostId, jail: banEvents.jail })
        .from(banEvents)
        .where(and(named, inArray(banEvents.domain, names)))
        .all()
    : [];
  const paths = names.length
    ? db
        .select({ domain: banEvents.domain, path: banEvents.path, bans })
        .from(banEvents)
        .where(and(named, inArray(banEvents.domain, names), sql`${banEvents.path} <> ''`))
        .groupBy(banEvents.domain, banEvents.path)
        .orderBy(desc(bans))
        .all()
    : [];
  const ipRows = names.length
    ? db
        .select({ domain: banEvents.domain, ip: banEvents.ip, count: bans })
        .from(banEvents)
        .where(and(named, inArray(banEvents.domain, names)))
        .groupBy(banEvents.domain, banEvents.ip)
        .orderBy(desc(bans))
        .all()
    : [];
  const lookup = memoized(locate);
  const counts = db
    .select({
      withDomain: sql<number>`SUM(CASE WHEN ${banEvents.domain} <> '' THEN 1 ELSE 0 END)`,
      unread: sql<number>`SUM(CASE WHEN ${banEvents.domain} IS NULL THEN 1 ELSE 0 END)`,
    })
    .from(banEvents)
    .where(inPeriod)
    .get();
  return {
    domains: top.map((t) => ({
      domain: t.domain ?? '',
      bans: t.bans,
      ips: t.ips,
      jails: jails.filter((j) => j.domain === t.domain).map((j) => label(j.hostId, j.jail)),
      paths: paths
        .filter((p) => p.domain === t.domain)
        .slice(0, TOP_PATHS)
        .map((p) => ({ path: p.path ?? '', bans: p.bans })),
      lastBanAt: new Date((t.last ?? 0) * 1000).toISOString(),
      topIps: located(
        lookup,
        ipRows
          .filter((r) => r.domain === t.domain)
          .slice(0, TOP_IPS)
          .map(({ ip, count }) => ({ ip, count })),
      ),
    })),
    withDomain: counts?.withDomain ?? 0,
    unread: counts?.unread ?? 0,
  };
}

type Target = { domain: string | null; path: string | null };
const ID_CHUNK = 500;
const secondsOf = (iso: string) => Math.floor(Date.parse(iso) / 1000);

// Running bans come from fail2ban, which keeps no site: each takes the one of its row in the history
// (same instance, jail, address and time). A ban newer than the last sync has none yet.
export function withBanTargets<T extends { jail: string; ip: string; bannedAt: string }>(
  db: Db,
  hostId: number,
  bans: T[],
): (T & Partial<Target>)[] {
  const ips = [...new Set(bans.map((b) => b.ip))];
  const targets = new Map<string, Target>();
  for (let i = 0; i < ips.length; i += ID_CHUNK) {
    const rows = db
      .select({
        jail: banEvents.jail,
        ip: banEvents.ip,
        bannedAt: banEvents.bannedAt,
        domain: banEvents.domain,
        path: banEvents.path,
      })
      .from(banEvents)
      .where(and(eq(banEvents.hostId, hostId), inArray(banEvents.ip, ips.slice(i, i + ID_CHUNK))))
      .all();
    for (const r of rows) targets.set(`${r.jail} ${r.ip} ${r.bannedAt}`, { domain: r.domain, path: r.path });
  }
  return bans.map((ban) => ({ ...ban, ...targets.get(`${ban.jail} ${ban.ip} ${secondsOf(ban.bannedAt)}`) }));
}

// The log lines about a ban (ban, restore, unban, already banned) take the site of the latest ban of
// that address in that jail up to the line's time. "Found" lines precede the ban: fail2ban keeps the
// request only when it bans.
const ABOUT_A_BAN = new Set(['ban', 'restore', 'unban', 'already']);
// The log line is written just after fail2ban records the ban
const LINE_LAG_S = 2;

export function withLineTargets<T extends LogLine>(db: Db, hostId: number, lines: T[]): T[] {
  const seen = new Map<string, Target | undefined>();
  return lines.map((line) => {
    if (!line.ip || !line.jail || !line.event || !ABOUT_A_BAN.has(line.event)) return line;
    const until = Math.floor(line.time / 1000) + LINE_LAG_S;
    const key = `${line.jail} ${line.ip} ${until}`;
    if (!seen.has(key)) {
      const row = db
        .select({ domain: banEvents.domain, path: banEvents.path })
        .from(banEvents)
        .where(
          and(
            eq(banEvents.hostId, hostId),
            eq(banEvents.jail, line.jail),
            eq(banEvents.ip, line.ip),
            lte(banEvents.bannedAt, until),
          ),
        )
        .orderBy(desc(banEvents.bannedAt))
        .limit(1)
        .get();
      seen.set(key, row);
    }
    const target = seen.get(key);
    return target ? { ...line, ...target } : line;
  });
}
