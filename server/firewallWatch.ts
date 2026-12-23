import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type {
  AlignmentKind,
  FirewallAlignment,
  FirewallAudit,
  FirewallIssue,
  StoredAlignment,
} from '../shared/firewall.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { firewallAlignment, hosts } from './db/schema.ts';
import { readFirewallAudit } from './firewallAudit.ts';
import { notifyFirewall } from './notifications.ts';

// Every instance's firewall alignment, checked each hour (read only): a notification goes out when
// it changes, not at each check. The first check of an instance only speaks up when it has issues.

const CHECK_MS = 60 * 60 * 1000;
// After a start, once the agents had time to connect
const FIRST_MS = 5 * 60 * 1000;

const kindsOf = (a: FirewallAlignment) =>
  [...new Set(a.issues.filter((i) => i.severity !== 'info').map((i) => i.kind))].sort((a, b) => a.localeCompare(b));

export function storedAlignment(app: FastifyInstance, hostId: number): StoredAlignment | null {
  const row = app.db.select().from(firewallAlignment).where(eq(firewallAlignment.hostId, hostId)).get();
  if (!row || row.state === 'unknown') return null;
  return { state: row.state, kinds: row.kinds as AlignmentKind[], checkedAt: row.checkedAt.toISOString() };
}

export function recordAlignment(app: FastifyInstance, hostId: number, alignment: FirewallAlignment) {
  // Nothing readable says nothing about the firewall: an agent offline must not count as a change
  if (alignment.state === 'unknown') return;
  const kinds = kindsOf(alignment);
  const before = app.db.select().from(firewallAlignment).where(eq(firewallAlignment.hostId, hostId)).get();
  const row = { state: alignment.state, kinds, checkedAt: new Date() };
  app.db
    .insert(firewallAlignment)
    .values({ hostId, ...row })
    .onConflictDoUpdate({ target: firewallAlignment.hostId, set: row })
    .run();
  const changed = before ? before.state !== row.state || before.kinds.join() !== kinds.join() : row.state === 'issues';
  if (changed) notifyFirewall(app.db, hostId, alignment.state, kinds);
}

// Critical issues of each instance's last audit (bans the firewall does not hold), for the dashboard.
// In memory: read again a few minutes after a start
const critical = new WeakMap<Db, Map<number, FirewallIssue[]>>();
export const lastFirewallIssues = (app: FastifyInstance, hostId: number) => critical.get(app.db)?.get(hostId) ?? [];

export function recordAudit(app: FastifyInstance, hostId: number, { issues, alignment }: FirewallAudit) {
  const byHost = critical.get(app.db) ?? new Map<number, FirewallIssue[]>();
  critical.set(app.db, byHost);
  byHost.set(
    hostId,
    issues.filter((i) => i.severity === 'critical'),
  );
  recordAlignment(app, hostId, alignment);
}

// A ban made or ended while the firewall was being read looks like a missing one: an issue kept until
// the next hour must be there twice
async function confirmedAudit(connector: Fail2banConnector): Promise<FirewallAudit> {
  const first = await readFirewallAudit(connector);
  if (!first.issues.some((i) => i.severity === 'critical')) return first;
  const key = (i: FirewallIssue) => [i.kind, i.jail, i.target, i.ip].join(' ');
  const before = new Set(first.issues.map(key));
  const second = await readFirewallAudit(connector);
  return { ...second, issues: second.issues.filter((i) => before.has(key(i))) };
}

// An unreachable instance or an agent offline is checked again next hour
export const checkAll = (app: FastifyInstance) =>
  Promise.allSettled(
    app.db
      .select()
      .from(hosts)
      .all()
      .map(async (host) => recordAudit(app, host.id, await confirmedAudit(app.connect(host)))),
  );

export function startFirewallWatch(app: FastifyInstance) {
  let first: NodeJS.Timeout | undefined;
  let interval: NodeJS.Timeout | undefined;
  app.addHook('onReady', (done) => {
    first = setTimeout(() => void checkAll(app), FIRST_MS);
    first.unref();
    interval = setInterval(() => void checkAll(app), CHECK_MS);
    interval.unref();
    done();
  });
  app.addHook('onClose', (_instance, done) => {
    clearTimeout(first);
    clearInterval(interval);
    done();
  });
}
