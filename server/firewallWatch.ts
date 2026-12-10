import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AlignmentKind, FirewallAlignment, StoredAlignment } from '../shared/firewall.ts';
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

// An unreachable instance or an agent offline is checked again next hour
export const checkAll = (app: FastifyInstance) =>
  Promise.allSettled(
    app.db
      .select()
      .from(hosts)
      .all()
      .map(async (host) => recordAlignment(app, host.id, (await readFirewallAudit(app.connect(host))).alignment)),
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
