import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../appError.ts';
import { auditLog, banEvents, hosts } from '../db/schema.ts';
import { buildTestApp, fakeConnector, pw } from '../test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const ADMIN = { username: 'admin', password: pw('all-admin') };
const now = Math.floor(Date.now() / 1000);

let app: FastifyInstance;
let cookie: string;
// Bans asked through the fake connectors, as "hostId/jail/target"
const banned: string[] = [];
// Each instance's allow list, as its fake fail2ban holds it
let allowed: Record<number, string[]> = {};
afterEach(() => app.close());

const jail = (name: string, banned: string[]) => ({
  name,
  currentlyFailed: 0,
  totalFailed: 0,
  currentlyBanned: banned.length,
  totalBanned: banned.length,
  bannedIps: banned,
  fileList: '',
});
const ban = (ip: string, jailName: string) => ({
  ip,
  jail: jailName,
  bannedAt: new Date().toISOString(),
  bantime: 600,
  failures: 3,
});

// Instance 1 « local » and 2 « Remote », both reachable, plus 3 « Away », an agent that never connected
async function start() {
  allowed = { 1: ['127.0.0.1/8'], 2: ['127.0.0.1/8', '104.16.0.0/13'] };
  app = await buildTestApp({
    connect: (host) =>
      fakeConnector({
        listJails: async () => [jail('sshd', host.id === 1 ? [] : ['203.0.113.5'])],
        jail: async (name) => jail(name, []),
        jailConfigs: async () => [],
        // Only the allow list matters to the global allow list view
        jailSettings: async () => ({ ignoreip: allowed[host.id] ?? [] }) as never,
        setJailSettings: async (_jail, { ignoreipAdd = [], ignoreipRemove = [] }) => {
          const kept = (allowed[host.id] ?? []).filter((ip) => !ignoreipRemove.includes(ip));
          allowed[host.id] = [...kept, ...ignoreipAdd];
          return { persisted: host.id === 1 };
        },
        activeBans: async () => (host.id === 1 ? [] : [ban('203.0.113.5', 'sshd')]),
        logLines: async () => ({
          path: '/var/log/fail2ban.log',
          readable: host.id !== 3,
          lines: (host.id === 1 ? [3000, 1000] : host.id === 2 ? [2000] : []).map((time) => ({
            time,
            logger: 'fail2ban.actions',
            level: 'NOTICE',
            message: `line ${time}`,
            jail: 'sshd',
            ip: null,
            event: null,
          })),
          more: false,
        }),
        ban: async (jailName, target) => {
          if (jailName === 'missing') throw new AppError('NOT_FOUND', 'No such jail');
          banned.push(`${host.id}/${jailName}/${target}`);
        },
      }),
  });
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', headers: ORIGIN, payload: ADMIN });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  const paths = (n: number) => ({
    socketPath: `/tmp/f2b-${n}.sock`,
    dbPath: `/tmp/f2b-${n}.sqlite3`,
    confPath: '/tmp/f2b',
  });
  app.db
    .insert(hosts)
    .values({ name: 'Remote', mode: 'external', ...paths(2) })
    .run();
  app.db.insert(hosts).values({ name: 'Away', mode: 'agent', socketPath: '', dbPath: '', confPath: '' }).run();
  const event = (hostId: number, ip: string, jailName: string, ago: number) => ({
    hostId,
    ip,
    jail: jailName,
    bannedAt: now - ago,
    bantime: 600,
    failures: 3,
  });
  app.db
    .insert(banEvents)
    .values([
      event(1, '198.51.100.1', 'sshd', 60),
      event(2, '198.51.100.1', 'sshd', 120),
      event(2, '198.51.100.2', 'nginx', 180),
    ])
    .run();
}

const get = (url: string, headers: Record<string, string> = { cookie }) =>
  app.inject({ method: 'GET', url, headers }).then((r) => r.json().result);

describe('global view', () => {
  it('adds up the history of every instance, jails labelled by instance', async () => {
    await start();
    const { stats } = await get('/api/all/stats?days=1');
    expect(stats.totalBans).toBe(3);
    expect(stats.uniqueIps).toBe(2);
    expect(stats.topJails.map((j: { jail: string }) => j.jail).sort()).toEqual([
      'Remote/nginx',
      'Remote/sshd',
      'local/sshd',
    ]);
    // The per-instance route keeps plain jail names
    expect((await get('/api/hosts/2/stats?days=1')).stats.topJails.map((j: { jail: string }) => j.jail).sort()).toEqual(
      ['nginx', 'sshd'],
    );
  });

  it('merges the logs of every instance by time, each line with its instance', async () => {
    await start();
    const all = await get('/api/all/logs?limit=2');
    expect(all.lines.map((l: { time: number; hostId: number }) => [l.time, l.hostId])).toEqual([
      [3000, 1],
      [2000, 2],
    ]);
    expect(all.more).toBe(true);
    expect((await get('/api/all/logs')).lines).toHaveLength(3);
  });

  it('finds an address banned on two machines and says which ones', async () => {
    await start();
    const { threats } = await get('/api/all/threats?hours=1');
    expect(threats).toMatchObject([{ ip: '198.51.100.1', bans: 2, hostIds: [1, 2] }]);
    expect(threats[0].jails.sort()).toEqual(['Remote/sshd', 'local/sshd']);
    // One instance alone sees a single ban: no repeat there
    expect((await get('/api/hosts/2/threats?hours=1')).threats).toEqual([]);
  });

  it('tags each history row with its instance', async () => {
    await start();
    const { bans } = await get('/api/all/history?ip=198.51.100.1');
    expect(bans.map((b: { hostId: number; jail: string }) => [b.hostId, b.jail])).toEqual([
      [1, 'local/sshd'],
      [2, 'Remote/sshd'],
    ]);
  });

  it('reads live bans and jails from each instance, reporting the silent ones', async () => {
    await start();
    const live = await get('/api/all/bans');
    expect(live.bans).toMatchObject([{ ip: '203.0.113.5', jail: 'Remote/sshd', hostId: 2 }]);
    expect(live.unreachable).toEqual([{ hostId: 3, name: 'Away' }]);
    const { jails, unreachable } = await get('/api/all/jails');
    expect(jails.map((j: { name: string; hostId: number }) => [j.hostId, j.name])).toEqual([
      [1, 'local/sshd'],
      [2, 'Remote/sshd'],
    ]);
    expect(unreachable).toEqual([{ hostId: 3, name: 'Away' }]);
  });

  it('lists the machine BanviewR runs on before the agents', async () => {
    await start();
    // Created after the agent, still listed before it
    app.db
      .insert(hosts)
      .values({ name: 'Later', mode: 'external', socketPath: '/tmp/f2b-9.sock', dbPath: '', confPath: '' })
      .run();
    const names = async () => (await get('/api/hosts')).hosts.map((h: { name: string }) => h.name);
    expect(await names()).toEqual(['local', 'Remote', 'Later', 'Away']);
  });

  it('lists the main instance first, set by an admin session and audited', async () => {
    await start();
    const put = (headers: Record<string, string>) =>
      app.inject({ method: 'PUT', url: '/api/hosts/3/primary', headers }).then((r) => r.json().result);
    const answer = await put({ ...ORIGIN, cookie });
    expect(answer.host).toMatchObject({ name: 'Away', primary: true });
    const { hosts: list } = await get('/api/hosts');
    expect(list.map((h: { name: string; primary: boolean }) => [h.name, h.primary])).toEqual([
      ['Away', true],
      ['local', false],
      ['Remote', false],
    ]);
    expect(app.db.select().from(auditLog).all().at(-1)).toMatchObject({ action: 'host.primary', hostId: 3 });

    // A token, even an admin one, cannot change it
    const token = await app
      .inject({
        method: 'POST',
        url: '/api/tokens',
        headers: { ...ORIGIN, cookie },
        payload: { name: 't', scopes: ['admin'] },
      })
      .then((r) => r.json().result.secret as string);
    expect((await put({ authorization: `Bearer ${token}` })).code).toBe('FORBIDDEN');
  });

  it('keeps a limited token to its own instances', async () => {
    await start();
    const created = await app
      .inject({
        method: 'POST',
        url: '/api/tokens',
        headers: { ...ORIGIN, cookie },
        payload: { name: 'remote only', scopes: ['read'], hostIds: [2] },
      })
      .then((r) => r.json().result);
    const asToken = { authorization: `Bearer ${created.secret}` };
    const { stats } = await get('/api/all/stats?days=1', asToken);
    expect(stats.totalBans).toBe(2);
    expect((await get('/api/all/bans', asToken)).unreachable).toEqual([]);
    const { threats } = await get('/api/all/threats?hours=1', asToken);
    expect(threats).toEqual([]);
    const { compare } = await get('/api/all/ignoreip', asToken);
    expect(compare.hosts.map((h: { hostId: number }) => h.hostId)).toEqual([2]);
  });

  it('puts the allow lists side by side, an instance that cannot answer listed with why', async () => {
    await start();
    const { compare } = await get('/api/all/ignoreip');
    expect(compare.hosts).toEqual([
      { hostId: 1, name: 'local', jails: 1, error: null },
      { hostId: 2, name: 'Remote', jails: 1, error: null },
      { hostId: 3, name: 'Away', jails: 0, error: 'Agent not connected' },
    ]);
    expect(compare.entries.map((e: { entry: string; on: unknown[] }) => [e.entry, e.on.length])).toEqual([
      ['127.0.0.1/8', 2],
      ['104.16.0.0/13', 1],
    ]);
    expect(compare.alerts).toEqual([]);
  });

  describe('changes to the allow lists', () => {
    const change = (payload: object, headers: Record<string, string> = { ...ORIGIN, cookie }) =>
      app.inject({ method: 'POST', url: '/api/all/ignoreip', headers, payload }).then((r) => r.json().result);

    it('allows and names an address, each instance answering on its own', async () => {
      await start();
      const { results } = await change({ entry: '203.0.113.7/32', name: ' Home ', mine: true, addTo: [1, 2, 3] });
      expect(results).toEqual([
        { hostId: 1, name: 'local', jails: 1, persisted: true, error: null },
        { hostId: 2, name: 'Remote', jails: 1, persisted: false, error: null },
        { hostId: 3, name: 'Away', jails: 0, persisted: false, error: 'Agent not connected' },
      ]);
      const { compare } = await get('/api/all/ignoreip');
      const home = compare.entries.find((e: { entry: string }) => e.entry === '203.0.113.7');
      expect(home).toMatchObject({ name: 'Home', mine: true });
      const logged = app.db.select().from(auditLog).all();
      expect(logged.map((l) => l.action)).toEqual(
        expect.arrayContaining(['allowlist.name', 'jail.settings', 'jail.settings']),
      );
      // Asked again: nothing to do
      const again = await change({ entry: '203.0.113.7', name: 'Home', mine: true, addTo: [1] });
      expect(again.results[0]).toMatchObject({ jails: 0, error: null });
      expect(allowed[1]).toEqual(['127.0.0.1/8', '203.0.113.7']);
    });

    it('keeps a comment and tags on an entry, hidden from a token kept to one instance', async () => {
      await start();
      const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, headers: object = { cookie }) =>
        app
          .inject({ method, url: `/api${url}`, headers: { ...ORIGIN, ...headers }, payload })
          .then((r) => r.json().result);
      const first = async (headers?: Record<string, string>) =>
        (await get('/api/all/ignoreip', headers)).compare.entries[0];

      const { tag } = await send('POST', '/ip-tags', { name: ' Office ', color: 'cat-2' });
      expect(tag).toMatchObject({ name: 'Office', color: 'cat-2' });
      expect((await send('POST', '/ip-tags', { name: 'office', color: 'cat-1' })).code).toBe('CONFLICT');
      // Written another way than fail2ban does: the same network
      const note = { entry: '127.0.0.0/8', comment: 'Itself', tagIds: [tag.id] };
      expect((await send('PUT', '/ip-notes', note)).ok).toBe(true);
      expect(await first()).toMatchObject({ entry: '127.0.0.1/8', comment: 'Itself', tags: [tag] });
      expect((await send('PUT', '/ip-notes', { ...note, tagIds: [99] })).code).toBe('NOT_FOUND');
      expect((await get('/api/ip-notes')).notes).toEqual([{ entry: '127.0.0.0/8', comment: 'Itself', tags: [tag] }]);
      // A change that says nothing of the note leaves it
      await change({ entry: '127.0.0.0/8', name: 'Loop' });
      expect(await first()).toMatchObject({ name: 'Loop', comment: 'Itself', tags: [tag] });
      await change({ entry: '127.0.0.0/8', note: { comment: 'Changed', tagIds: [tag.id] } });
      expect(await first()).toMatchObject({ comment: 'Changed', tags: [tag] });

      const payload = { name: 'one', scopes: ['write'], hostIds: [1] };
      const { secret } = await send('POST', '/tokens', payload);
      const asToken = { authorization: `Bearer ${secret}` };
      expect(await first(asToken)).toMatchObject({ comment: '', tags: [] });
      expect((await get('/api/ip-tags', asToken)).tags).toEqual([]);
      expect((await get('/api/ip-notes', asToken)).notes).toEqual([]);
      expect((await send('PUT', '/ip-notes', note, asToken)).code).toBe('FORBIDDEN');

      expect((await send('DELETE', `/ip-tags/${tag.id}`)).ok).toBe(true);
      expect(await first()).toMatchObject({ comment: 'Changed', tags: [] });
    });

    it('takes an entry out as fail2ban wrote it, and forgets an empty name', async () => {
      await start();
      await change({ entry: '127.0.0.0/8', name: 'Itself' });
      const { results } = await change({ entry: '127.0.0.0/8', removeFrom: [2] });
      expect(results).toMatchObject([{ hostId: 2, jails: 1, error: null }]);
      expect(allowed).toEqual({ 1: ['127.0.0.1/8'], 2: ['104.16.0.0/13'] });
      const { compare } = await get('/api/all/ignoreip');
      expect(compare.entries.map((e: { name: string }) => e.name)).toEqual(['', '']);
    });

    it('refuses host names, very wide ranges, unknown instances and tokens that only read', async () => {
      await start();
      const before = structuredClone(allowed);
      expect((await change({ entry: 'home.example.org', addTo: [1] })).code).toBe('VALIDATION');
      expect((await change({ entry: '0.0.0.0/0', addTo: [1] })).code).toBe('VALIDATION');
      expect((await change({ entry: '203.0.113.7', addTo: [1], removeFrom: [1] })).code).toBe('VALIDATION');
      expect((await change({ entry: '203.0.113.7', addTo: [1, 99] })).code).toBe('NOT_FOUND');
      const token = await app
        .inject({
          method: 'POST',
          url: '/api/tokens',
          headers: { ...ORIGIN, cookie },
          payload: { name: 'write', scopes: ['write'], hostIds: [1] },
        })
        .then((r) => r.json().result);
      const asToken = { authorization: `Bearer ${token.secret}` };
      expect((await change({ entry: '203.0.113.7', addTo: [1] }, asToken)).ok).toBe(false);
      expect(allowed).toEqual(before);
      // A token kept to one instance is not told the names
      await change({ entry: '127.0.0.0/8', name: 'Itself' });
      const { compare } = await get('/api/all/ignoreip', asToken);
      expect(compare.entries[0]).toMatchObject({ entry: '127.0.0.1/8', name: '' });
    });
  });

  it('bans one address on several instances, each in its jail, each answering on its own', async () => {
    await start();
    banned.length = 0;
    const post = (payload: object, headers: Record<string, string> = { ...ORIGIN, cookie }) =>
      app.inject({ method: 'POST', url: '/api/all/ban', headers, payload }).then((r) => r.json().result);
    const { results } = await post({
      target: '203.0.113.9',
      on: [
        { hostId: 1, jail: 'sshd' },
        { hostId: 2, jail: 'missing' },
        { hostId: 3, jail: 'sshd' },
      ],
    });
    expect(results).toEqual([
      { hostId: 1, jail: 'sshd', ok: true, code: null, error: null },
      { hostId: 2, jail: 'missing', ok: false, code: 'NOT_FOUND', error: 'No such jail' },
      // An agent that never connected
      { hostId: 3, jail: 'sshd', ok: false, code: 'UNAVAILABLE', error: 'Agent not connected' },
    ]);
    expect(banned).toEqual(['1/sshd/203.0.113.9']);
    const audits = app.db
      .select()
      .from(auditLog)
      .all()
      .filter((a) => a.action === 'jail.ban')
      .map((a) => [a.hostId, a.ok]);
    expect(audits).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    // Own address refused everywhere, one jail per instance
    expect((await post({ target: '127.0.0.1', on: [{ hostId: 1, jail: 'sshd' }] })).results[0].code).toBe('CONFLICT');
    expect(
      (
        await post({
          target: '203.0.113.9',
          on: [
            { hostId: 1, jail: 'a' },
            { hostId: 1, jail: 'b' },
          ],
        })
      ).code,
    ).toBe('VALIDATION');

    // A token limited to instance 2 bans only there
    const created = await app
      .inject({
        method: 'POST',
        url: '/api/tokens',
        headers: { ...ORIGIN, cookie },
        payload: { name: 'remote only', scopes: ['write'], hostIds: [2] },
      })
      .then((r) => r.json().result);
    const limited = await post(
      {
        target: '203.0.113.10',
        on: [
          { hostId: 1, jail: 'sshd' },
          { hostId: 2, jail: 'sshd' },
        ],
      },
      { authorization: `Bearer ${created.secret}` },
    );
    expect(limited.results.map((r: { ok: boolean; code: string | null }) => [r.ok, r.code])).toEqual([
      [false, 'FORBIDDEN'],
      [true, null],
    ]);
  });
});
