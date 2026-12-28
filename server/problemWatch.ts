import { and, eq, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from './db/index.ts';
import { agents, blocklists, hostProblems, hosts } from './db/schema.ts';
import { lastAudit } from './firewallWatch.ts';
import { notifyProblem } from './notifications.ts';

// What breaks on an instance and no other watch sends: read each minute from what the background jobs
// left, sent once when it appears and once when it ends. Jails, the firewall's alignment and Cloudflare
// have their own watch.

const CHECK_MS = 60_000;
// Shorter is a restart, not a breakdown
export const OFFLINE_MS = 5 * 60_000;

type Host = typeof hosts.$inferSelect;
// Problems of one kind now, null when this round cannot tell: what was known stays
type Found = Record<'offline' | 'bansMissing' | 'firewallUnread' | 'blocklist' | 'agentUpdate', string[] | null>;

// Since when each instance has not answered, in memory: a start of BanviewR gives them 5 minutes again
const silent = new WeakMap<Db, Map<number, number>>();

const answers = (app: FastifyInstance, host: Host) =>
  host.mode === 'agent'
    ? app.agents.online(host.id) !== null
    : app
        .connect(host)
        .status()
        .then(
          (s) => s.reachable,
          () => false,
        );

function offline(app: FastifyInstance, hostId: number, up: boolean, expected: boolean, now: number) {
  const since = silent.get(app.db) ?? new Map<number, number>();
  silent.set(app.db, since);
  if (up || !expected) {
    since.delete(hostId);
    return [];
  }
  const start = since.get(hostId) ?? now;
  since.set(hostId, start);
  return now - start >= OFFLINE_MS ? ['offline'] : null;
}

const flag = (kind: keyof Found, on: boolean) => (on ? [kind] : []);

async function checkHost(app: FastifyInstance, host: Host, now: number) {
  const { db } = app;
  const before = db.select().from(hostProblems).where(eq(hostProblems.hostId, host.id)).get();
  const agent = db.select().from(agents).where(eq(agents.hostId, host.id)).get();
  const up = await answers(app, host);
  const seen = up || (before?.seen ?? false) || Boolean(agent?.version);
  // An agent an admin cut off is meant to be silent
  const expected = seen && !agent?.revokedAt;
  const audit = lastAudit(app, host.id);
  const failing = db
    .select({ name: blocklists.name })
    .from(blocklists)
    .where(and(eq(blocklists.hostId, host.id), eq(blocklists.enabled, true), ne(blocklists.lastError, '')))
    .all();
  const found: Found = {
    offline: offline(app, host.id, up, expected, now),
    bansMissing: audit?.confirmed
      ? [...new Set(audit.critical.map((i) => `bansMissing:${i.jail ?? i.target ?? '?'}`))]
      : null,
    firewallUnread: audit ? flag('firewallUnread', audit.unread) : null,
    blocklist: failing.map((b) => `blocklist:${b.name}`),
    agentUpdate: flag('agentUpdate', Boolean(agent?.updateError)),
  };
  const known = before?.problems ?? [];
  const problems = Object.entries(found).flatMap(
    ([kind, list]) => list ?? known.filter((p) => p === kind || p.startsWith(`${kind}:`)),
  );
  const appeared = problems.filter((p) => !known.includes(p));
  const ended = known.filter((p) => !problems.includes(p));
  if (before && before.seen === seen && !appeared.length && !ended.length) return;
  const row = { problems, seen };
  db.insert(hostProblems)
    .values({ hostId: host.id, ...row })
    .onConflictDoUpdate({ target: hostProblems.hostId, set: row })
    .run();
  if (appeared.length) notifyProblem(db, host.id, 'issues', appeared);
  if (ended.length) notifyProblem(db, host.id, 'resolved', ended);
}

export const checkProblems = async (app: FastifyInstance, now = Date.now()) =>
  Promise.allSettled(
    app.db
      .select()
      .from(hosts)
      .all()
      .map((host) => checkHost(app, host, now)),
  );

export function startProblemWatch(app: FastifyInstance) {
  let interval: NodeJS.Timeout | undefined;
  // A slow round is never doubled: two at once would send the same thing twice
  let busy = false;
  app.addHook('onReady', (done) => {
    interval = setInterval(() => {
      if (busy) return;
      busy = true;
      checkProblems(app)
        .catch((err: unknown) => app.log.warn({ err }, 'Problem watch failed'))
        .finally(() => {
          busy = false;
        });
    }, CHECK_MS);
    interval.unref();
    done();
  });
  app.addHook('onClose', (_instance, done) => {
    clearInterval(interval);
    done();
  });
}
