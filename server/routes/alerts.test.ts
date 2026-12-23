import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { AlertRow } from '../../shared/alerts.ts';
import type { Fail2banConnector } from '../connectors/connector.ts';
import { blocklists, cloudflareTargets, hosts, jailHealth, webhooks } from '../db/schema.ts';
import { checkAll } from '../firewallWatch.ts';
import { addUser, buildTestApp, fakeConnector, pw, TEST_ORIGIN } from '../test-utils.ts';

let app: FastifyInstance;
let cookie: string;
afterEach(() => app.close());

async function start(connector: Partial<Fail2banConnector>) {
  app = await buildTestApp({ connect: () => fakeConnector(connector) });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: TEST_ORIGIN,
    payload: { username: 'admin', password: pw('alerts-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
}
const read = async (headers: Record<string, string> = { cookie }, url = '/api/hosts/1/alerts') =>
  (await app.inject({ method: 'GET', url, headers })).json().result;
const kinds = (alerts: AlertRow[]) => alerts.map((a) => a.kind);

const ban = (ip: string, jail: string) => ({
  ip,
  jail,
  bannedAt: '2026-12-23T10:00:00.000Z',
  bantime: 3600,
  failures: 5,
});
const bans = [
  ban('172.64.1.1', 'npm'),
  ban('172.64.1.1', 'recidive'),
  ban('203.0.113.7', 'sshd'),
  ban('2a06:98c0:3600::103', 'recidive'),
];
const masked = { site: 'shop.example.com', named: true, lines: 10, cloudflare: 10, state: 'masked' } as const;
const quiet: Partial<Fail2banConnector> = {
  activeBans: async () => [],
  siteChecks: async () => ({ files: 0, unreadable: 0, sites: [] }),
};

describe('alerts', () => {
  it('says nothing when all is well', async () => {
    await start(quiet);
    expect(await read()).toMatchObject({ alerts: [], unchecked: [] });
  });

  it('tells Cloudflare addresses banned, once each, and sites logging them', async () => {
    let reads = 0;
    await start({
      activeBans: async () => bans,
      siteChecks: async () => {
        reads++;
        return { files: 1, unreadable: 0, sites: [masked] };
      },
    });
    const { alerts } = await read();
    expect(alerts).toEqual([
      {
        kind: 'cloudflareBanned',
        level: 'danger',
        hostId: 1,
        count: 1,
        names: ['npm', 'recidive'],
        ips: ['172.64.1.1'],
      },
      { kind: 'sitesMasked', level: 'danger', hostId: 1, count: 1, names: ['shop.example.com'], ips: [] },
    ]);
    // The logs are not read again at each refresh
    await read();
    expect(reads).toBe(1);
  });

  it('says an instance could not be checked, and keeps the stored warnings', async () => {
    await start({});
    app.db
      .insert(jailHealth)
      .values({ hostId: 1, issues: ['blind:sshd', 'stale:/etc/fail2ban/filter.d/sshd.conf'], checkedAt: new Date() })
      .run();
    const { alerts, unchecked } = await read();
    expect(unchecked).toEqual([1]);
    expect(alerts).toMatchObject([
      { kind: 'jailsBlind', names: ['sshd'] },
      { kind: 'filtersStale', names: ['sshd.conf'] },
    ]);
  });

  it('tells a log it cannot read apart from a blind jail', async () => {
    await start(quiet);
    const issues = ['blind:sshd', 'filterError:broken', 'noSource:npm-4xx', 'noSource:npm-auth'];
    app.db.insert(jailHealth).values({ hostId: 1, issues, checkedAt: new Date() }).run();
    expect((await read()).alerts).toMatchObject([
      { kind: 'jailsBlind', level: 'danger', names: ['sshd', 'broken'] },
      { kind: 'jailsUnreadable', level: 'warn', names: ['npm-4xx', 'npm-auth'] },
    ]);
  });

  it('keeps sites and settings to signed-in admins, and other instances from a limited token', async () => {
    await start({ ...quiet, siteChecks: async () => ({ files: 1, unreadable: 0, sites: [masked] }) });
    const { db } = app;
    const second = db
      .insert(hosts)
      .values({ name: 'b', socketPath: '/b', dbPath: '/b', confPath: '/b' })
      .returning()
      .get();
    db.insert(blocklists)
      .values([
        { hostId: 1, name: 'failing', url: 'https://a.test', enabled: true, lastError: 'HTTP 500' },
        { hostId: 1, name: 'off', url: 'https://b.test', enabled: false, lastError: 'HTTP 500' },
        { hostId: 1, name: 'fine', url: 'https://c.test', enabled: true, lastError: '' },
        { hostId: second.id, name: 'other', url: 'https://d.test', enabled: true, lastError: 'HTTP 500' },
      ])
      .run();
    db.insert(webhooks)
      .values({ name: 'hook', kind: 'generic', target: 'https://h.test', lastError: 'HTTP 404' })
      .run();
    db.insert(cloudflareTargets)
      .values({
        name: 'cf',
        method: 'list',
        scope: 'account',
        scopeId: 'x',
        token: 'x',
        listName: 'x',
        tag: 'x',
        enabled: true,
        state: 'error',
      })
      .run();
    expect(kinds((await read()).alerts)).toEqual(['sitesMasked', 'cloudflareError', 'blocklist', 'notification']);

    const viewer = await addUser(app, cookie, 'viewer', 'viewer');
    expect(kinds((await read({ cookie: viewer })).alerts)).toEqual(['blocklist']);

    const created = await app.inject({
      method: 'POST',
      url: '/api/tokens',
      headers: { ...TEST_ORIGIN, cookie },
      payload: { name: 't', scopes: ['write'], hostIds: [1] },
    });
    const authorization = `Bearer ${created.json().result.secret}`;
    expect((await read({ authorization }, '/api/all/alerts')).alerts).toMatchObject([{ names: ['failing'] }]);
    expect((await read({ authorization }, `/api/hosts/${second.id}/alerts`)).code).toBe('FORBIDDEN');
  });

  it('tells a ban missing from the firewall only when a second reading confirms it', async () => {
    let sets = 0;
    let transient = true;
    await start({
      ...quiet,
      listJails: async () => [
        {
          name: 'sshd',
          currentlyFailed: 0,
          totalFailed: 0,
          currentlyBanned: 1,
          totalBanned: 1,
          bannedIps: ['203.0.113.7'],
          fileList: '',
        },
      ],
      jailActions: async () => ['ipset'],
      actionProperty: async () => 'ipset add f2b-sshd <ip>',
      firewall: async () =>
        ({
          iptables: null,
          nftables: null,
          ipset: `create f2b-sshd hash:ip\n${transient && sets++ > 0 ? 'add f2b-sshd 203.0.113.7\n' : ''}`,
        }) as never,
    });
    await checkAll(app);
    expect(kinds((await read()).alerts)).not.toContain('firewall');
    transient = false;
    await checkAll(app);
    expect((await read()).alerts).toMatchObject([{ kind: 'firewall', count: 1, names: ['sshd'] }]);
  });
});
