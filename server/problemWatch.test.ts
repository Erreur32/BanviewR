import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirewallAudit } from '../shared/firewall.ts';
import { agents, blocklists, hosts } from './db/schema.ts';
import { recordAudit } from './firewallWatch.ts';
import { checkProblems, OFFLINE_MS } from './problemWatch.ts';
import { buildTestApp, fakeConnector } from './test-utils.ts';

const sent = vi.hoisted(() => [] as [string, string[]][]);
vi.mock('./notifications.ts', async (actual) => ({
  ...(await actual<typeof import('./notifications.ts')>()),
  notifyFirewall: () => {},
  notifyProblem: (_db: unknown, _hostId: number, state: string, issues: string[]) => sent.push([state, issues]),
}));

let app: FastifyInstance;
let reachable: boolean;
beforeEach(async () => {
  reachable = true;
  sent.length = 0;
  const status = async () => ({ reachable, version: null, error: reachable ? null : ('NO_SOCKET' as const) });
  app = await buildTestApp({ connect: () => fakeConnector({ status }) });
});
afterEach(() => app.close());

const T0 = 1_800_000_000_000;
const audit = (critical: boolean, read = true): FirewallAudit => ({
  readable: { iptables: read, ipset: read, nftables: read },
  jails: [],
  issues: critical
    ? [{ severity: 'critical', kind: 'ip-missing', jail: 'sshd', target: 'f2b-sshd', ip: '203.0.113.7', fix: null }]
    : [],
  alignment: { state: 'unknown', managers: [], docker: false, legacy: null, mechanisms: [], issues: [] },
});

describe('problem watch', () => {
  it('sends a machine offline after 5 minutes, once, then its return', async () => {
    await checkProblems(app, T0);
    reachable = false;
    await checkProblems(app, T0);
    await checkProblems(app, T0 + OFFLINE_MS - 1);
    expect(sent).toEqual([]);
    await checkProblems(app, T0 + OFFLINE_MS);
    await checkProblems(app, T0 + OFFLINE_MS * 2);
    expect(sent).toEqual([['issues', ['offline']]]);
    reachable = true;
    await checkProblems(app, T0 + OFFLINE_MS * 3);
    expect(sent.at(-1)).toEqual(['resolved', ['offline']]);
  });

  it('says nothing of a restart, nor of a fail2ban that never answered', async () => {
    reachable = false;
    await checkProblems(app, T0);
    await checkProblems(app, T0 + OFFLINE_MS * 2);
    reachable = true;
    await checkProblems(app, T0 + OFFLINE_MS * 3);
    reachable = false;
    await checkProblems(app, T0 + OFFLINE_MS * 4);
    reachable = true;
    await checkProblems(app, T0 + OFFLINE_MS * 5);
    expect(sent).toEqual([]);
  });

  it('leaves out an agent an admin cut off', async () => {
    const host = app.db
      .insert(hosts)
      .values({ name: 'far', mode: 'agent', socketPath: '', dbPath: '', confPath: '' })
      .returning()
      .get();
    app.db.insert(agents).values({ hostId: host.id, version: '0.68.0', revokedAt: new Date() }).run();
    await checkProblems(app, T0);
    await checkProblems(app, T0 + OFFLINE_MS);
    expect(sent).toEqual([]);
    app.db.update(agents).set({ revokedAt: null }).where(eq(agents.hostId, host.id)).run();
    await checkProblems(app, T0 + OFFLINE_MS);
    await checkProblems(app, T0 + OFFLINE_MS * 2);
    expect(sent).toEqual([['issues', ['offline']]]);
  });

  it('sends missing bans only from a confirmed reading, and keeps what a round cannot tell', async () => {
    recordAudit(app, 1, audit(true));
    await checkProblems(app, T0);
    expect(sent).toEqual([]);
    recordAudit(app, 1, audit(true), true);
    await checkProblems(app, T0);
    expect(sent).toEqual([['issues', ['bansMissing:sshd']]]);
    recordAudit(app, 1, audit(false));
    await checkProblems(app, T0);
    expect(sent).toHaveLength(1);
    recordAudit(app, 1, audit(false), true);
    await checkProblems(app, T0);
    expect(sent.at(-1)).toEqual(['resolved', ['bansMissing:sshd']]);
  });

  it('sends each failing list, and an unreadable firewall', async () => {
    const list = { hostId: 1, url: 'https://a.test', enabled: true, lastError: 'HTTP 500' };
    app.db
      .insert(blocklists)
      .values({ ...list, name: 'one' })
      .run();
    recordAudit(app, 1, audit(false, false), true);
    await checkProblems(app, T0);
    app.db
      .insert(blocklists)
      .values({ ...list, name: 'two' })
      .run();
    await checkProblems(app, T0);
    app.db.update(blocklists).set({ lastError: '' }).run();
    await checkProblems(app, T0);
    expect(sent).toEqual([
      ['issues', ['firewallUnread', 'blocklist:one']],
      ['issues', ['blocklist:two']],
      ['resolved', ['blocklist:one', 'blocklist:two']],
    ]);
  });
});
