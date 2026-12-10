import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FirewallAlignment } from '../shared/firewall.ts';
import { firewallAlignment, hosts } from './db/schema.ts';
import { readFirewallAudit } from './firewallAudit.ts';
import { notifyFirewall } from './notifications.ts';

// Every instance's firewall alignment, checked each hour (read only): a notification goes out when
// it changes, not at each check. The first check of an instance only speaks up when it has issues.

const CHECK_MS = 60 * 60 * 1000;
// After a start, once the agents had time to connect
const FIRST_MS = 5 * 60 * 1000;

const kindsOf = (a: FirewallAlignment) =>
  [...new Set(a.issues.filter((i) => i.severity !== 'info').map((i) => i.kind))].sort();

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

export async function checkAll(app: FastifyInstance) {
  for (const host of app.db.select().from(hosts).all()) {
    try {
      const audit = await readFirewallAudit(app.connect(host));
      recordAlignment(app, host.id, audit.alignment);
    } catch {
      // Unreachable instance or agent offline: checked again next hour
    }
  }
}

export function startFirewallWatch(app: FastifyInstance) {
  let first: NodeJS.Timeout | undefined;
  let interval: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    first = setTimeout(() => void checkAll(app), FIRST_MS);
    first.unref();
    interval = setInterval(() => void checkAll(app), CHECK_MS);
    interval.unref();
  });
  app.addHook('onClose', async () => {
    clearTimeout(first);
    clearInterval(interval);
  });
}
