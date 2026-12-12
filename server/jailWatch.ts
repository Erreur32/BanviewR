import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type JailChecks, type JailChecksResult, jailCheckIssues } from '../shared/jailChecks.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { hosts, jailHealth } from './db/schema.ts';
import { notifyJails } from './notifications.ts';

// Every instance's jails checked every 6 hours (read only): a jail that stops seeing its log, after
// an upgrade most often (a program renamed, a filter left behind), sends a notification. Once when
// it appears, once when it is fixed; the first check of an instance only speaks up on a problem.

const CHECK_MS = 6 * 60 * 60 * 1000;
// After a start, once the agents had time to connect
const FIRST_MS = 10 * 60 * 1000;
// A result is kept this long: each check runs fail2ban-regex on every jail
const KEPT_MS = 10 * 60 * 1000;

const kept = new Map<number, { at: number; checks: JailChecks }>();
// One run at a time per instance: a second ask waits for the first
const running = new Map<number, Promise<JailChecks>>();

export function recordJailHealth(db: Db, hostId: number, checks: JailChecks) {
  const issues = jailCheckIssues(checks);
  const before = db.select().from(jailHealth).where(eq(jailHealth.hostId, hostId)).get();
  const row = { issues, checkedAt: new Date() };
  db.insert(jailHealth)
    .values({ hostId, ...row })
    .onConflictDoUpdate({ target: jailHealth.hostId, set: row })
    .run();
  const changed = before ? before.issues.join() !== issues.join() : issues.length > 0;
  if (changed) notifyJails(db, hostId, issues);
}

// Fresh or from the last few minutes; each fresh run also feeds the watch
export async function jailChecksOf(
  db: Db,
  hostId: number,
  connector: Fail2banConnector,
  fresh = false,
  now = Date.now(),
): Promise<JailChecksResult> {
  const last = kept.get(hostId);
  if (!fresh && last && now - last.at < KEPT_MS) return { ...last.checks, checkedAt: new Date(last.at).toISOString() };
  let run = running.get(hostId);
  if (!run) {
    run = connector.jailChecks().finally(() => running.delete(hostId));
    running.set(hostId, run);
  }
  const checks = await run;
  kept.set(hostId, { at: now, checks });
  recordJailHealth(db, hostId, checks);
  return { ...checks, checkedAt: new Date(now).toISOString() };
}

// For the tests: nothing kept between two of them
export const forgetJailChecks = () => kept.clear();

// An unreachable instance or an agent offline (or too old) is checked again next round
export const checkAllJails = (app: FastifyInstance) =>
  Promise.allSettled(
    app.db
      .select()
      .from(hosts)
      .all()
      .map((host) => jailChecksOf(app.db, host.id, app.connect(host), true)),
  );

export function startJailWatch(app: FastifyInstance) {
  let first: NodeJS.Timeout | undefined;
  let interval: NodeJS.Timeout | undefined;
  app.addHook('onReady', (done) => {
    first = setTimeout(() => void checkAllJails(app), FIRST_MS);
    first.unref();
    interval = setInterval(() => void checkAllJails(app), CHECK_MS);
    interval.unref();
    done();
  });
  app.addHook('onClose', (_instance, done) => {
    clearTimeout(first);
    clearInterval(interval);
    done();
  });
}
