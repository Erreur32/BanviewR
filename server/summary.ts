import { and, count, desc, eq, gte, inArray, lt, max, min, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { severity, trend, verdict } from '../shared/severity.ts';
import type { Summary } from '../shared/summary.ts';
import { banEvents, type hosts } from './db/schema.ts';
import { listJailRows } from './jailOps.ts';

type Host = typeof hosts.$inferSelect;
const DAY = 86_400;
// Before this, the first bans of the history fall inside the window compared with
const SLACK = 3600;

const iso = (at: number) => new Date(at * 1000).toISOString();

async function liveOf(app: FastifyInstance, host: Host) {
  const online = host.mode === 'agent' ? app.agents.online(host.id) : null;
  const agent = host.mode === 'agent' ? { online: online !== null, version: online?.version ?? null } : null;
  const jails = await listJailRows(app.connect(host)).catch(() => null);
  return {
    hostId: host.id,
    name: host.name,
    answers: jails !== null,
    bannedNow: jails?.reduce((total, j) => total + j.currentlyBanned, 0) ?? null,
    jails: jails && { running: jails.filter((j) => j.running).length, total: jails.length },
    agent,
  };
}

// The totals come from BanviewR's own history, so they hold while an instance is down
export async function summaryOf(app: FastifyInstance, list: Host[]): Promise<Summary> {
  const { db } = app;
  const ids = list.map((h) => h.id);
  const now = Math.floor(Date.now() / 1000);
  const mine = inArray(banEvents.hostId, ids);
  const between = (from: number, to?: number) =>
    and(mine, gte(banEvents.bannedAt, from), to === undefined ? undefined : lt(banEvents.bannedAt, to));
  const countOf = (from: number, to?: number) =>
    db
      .select({ bans: count(), uniqueIps: sql<number>`COUNT(DISTINCT ${banEvents.ip})` })
      .from(banEvents)
      .where(between(from, to))
      .get() ?? { bans: 0, uniqueIps: 0 };
  const firstBanAt =
    db
      .select({ at: min(banEvents.bannedAt) })
      .from(banEvents)
      .where(mine)
      .get()?.at ?? null;
  const period = (length: number) => {
    const current = countOf(now - length);
    const start = now - 2 * length;
    const known = firstBanAt !== null && firstBanAt <= start + SLACK;
    const previousBans = known ? countOf(start, now - length).bans : null;
    return { ...current, previousBans, change: trend(current.bans, previousBans) };
  };
  const perHost = (length: number) =>
    new Map(
      db
        .select({ hostId: banEvents.hostId, bans: count() })
        .from(banEvents)
        .where(between(now - length))
        .groupBy(banEvents.hostId)
        .all()
        .map((r) => [r.hostId, r.bans]),
    );
  const lastByHost = new Map(
    db
      .select({ hostId: banEvents.hostId, at: max(banEvents.bannedAt) })
      .from(banEvents)
      .where(mine)
      .groupBy(banEvents.hostId)
      .all()
      .map((r) => [r.hostId, r.at]),
  );
  // Every address that came back, not the first hundred of /threats: the levels must be exact
  const returning = db
    .select({ bans: count(), recidive: max(eq(banEvents.jail, 'recidive')) })
    .from(banEvents)
    .where(between(now - DAY))
    .groupBy(banEvents.ip)
    .having(gte(count(), 2))
    .all()
    .map((r) => ({ bans: r.bans, jails: Number(r.recidive) ? ['recidive'] : [] }));
  const last = db.select().from(banEvents).where(mine).orderBy(desc(banEvents.bannedAt), desc(banEvents.id)).get();

  const live = await Promise.all(list.map((host) => liveOf(app, host)));
  const day = period(DAY);
  const levels = severity(returning, day.uniqueIps);
  const [dayBans, weekBans] = [perHost(DAY), perHost(7 * DAY)];
  return {
    at: iso(now),
    day,
    week: period(7 * DAY),
    levels,
    verdict: verdict(levels, day.bans, day.previousBans ?? day.bans),
    lastBan: last ? { ip: last.ip, jail: last.jail, hostId: last.hostId, bannedAt: iso(last.bannedAt) } : null,
    bannedNow: live.reduce((total, h) => total + (h.bannedNow ?? 0), 0),
    jails: {
      running: live.reduce((total, h) => total + (h.jails?.running ?? 0), 0),
      total: live.reduce((total, h) => total + (h.jails?.total ?? 0), 0),
    },
    hosts: live.map((h) => {
      const at = lastByHost.get(h.hostId);
      return {
        ...h,
        dayBans: dayBans.get(h.hostId) ?? 0,
        weekBans: weekBans.get(h.hostId) ?? 0,
        lastBanAt: at ? iso(at) : null,
      };
    }),
    unreachable: live.filter((h) => !h.answers).map(({ hostId, name }) => ({ hostId, name })),
  };
}
