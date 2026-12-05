import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBlocklist } from './blocklists.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import { auditLog, blocklistEntries, blocklists, sessions } from './db/schema.ts';
import { expireManualEntries } from './manualBlocklist.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const LIST_URL = 'https://lists.example.test/drop.txt';

describe('parseBlocklist', () => {
  it('reads addresses and networks in the usual formats', () => {
    const text = [
      '# comment',
      '203.0.113.7',
      '198.51.100.0/24 ; SBL1234',
      'add someset 192.0.2.9',
      '203.0.113.7',
      '2001:db8::1',
      '1234.5.6.7',
      '203.0.113.8/32',
    ].join('\n');
    expect(parseBlocklist(text, [])).toEqual({
      entries: ['203.0.113.7', '198.51.100.0/24', '192.0.2.9', '203.0.113.8'],
      skipped: 0,
    });
  });

  it('leaves out private ranges, signed-in users and networks too wide', () => {
    const text = ['10.1.2.3', '192.168.0.0/16', '172.0.0.0/8', '100.0.0.0/6', '198.51.100.0/24', '203.0.113.7'].join(
      '\n',
    );
    expect(parseBlocklist(text, ['::ffff:198.51.100.9'])).toEqual({ entries: ['203.0.113.7'], skipped: 5 });
  });
});

describe('blocklist routes', () => {
  let app: FastifyInstance;
  let cookie: string;

  async function start(overrides: Partial<Fail2banConnector>) {
    app = await buildTestApp({ connect: () => fakeConnector(overrides) });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('blocklist-admin') },
    });
    cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  }
  afterEach(async () => {
    vi.unstubAllGlobals();
    await app.close();
  });

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app
      .inject({ method, url: `/api/hosts/1/blocklists${url}`, headers: { ...ORIGIN, cookie }, payload })
      .then((r) => r.json().result);

  it('adds a list off, loads it when turned on, removes it when turned off or deleted', async () => {
    const loadBlocklist = vi.fn(async () => {});
    const dropBlocklist = vi.fn(async () => {});
    await start({ loadBlocklist, dropBlocklist });
    const fetchMock = vi.fn(async () => new Response('203.0.113.7\n10.0.0.1\n198.51.100.20\n'));
    vi.stubGlobal('fetch', fetchMock);
    // A user signed in from a listed address
    const userId = app.db.select().from(sessions).get()?.userId ?? 0;
    app.db
      .insert(sessions)
      .values({ id: 'x', userId, expiresAt: new Date(Date.now() + 60_000), ip: '198.51.100.20', userAgent: '' })
      .run();

    const { blocklist } = await call('POST', '', { name: 'Drop', url: LIST_URL });
    expect(blocklist).toMatchObject({ enabled: false, set: `bvr-bl-${blocklist.id}`, lastError: null });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await call('POST', `/${blocklist.id}/refresh`)).code).toBe('CONFLICT');

    const on = await call('PATCH', `/${blocklist.id}`, { enabled: true });
    expect(on.blocklist).toMatchObject({ enabled: true, entries: 1, skipped: 2, lastError: '' });
    expect(loadBlocklist).toHaveBeenCalledWith(`bvr-bl-${blocklist.id}`, ['203.0.113.7']);
    expect(fetchMock).toHaveBeenCalledWith(LIST_URL, expect.anything());

    expect((await call('POST', `/${blocklist.id}/refresh`)).ok).toBe(true);
    expect((await call('PATCH', `/${blocklist.id}`, { enabled: false })).blocklist.enabled).toBe(false);
    expect((await call('DELETE', `/${blocklist.id}`)).ok).toBe(true);
    expect(dropBlocklist).toHaveBeenCalledTimes(2);
    expect(app.db.select().from(blocklists).all()).toEqual([]);
    expect(
      app.db
        .select()
        .from(auditLog)
        .all()
        .map((a) => a.action)
        .filter((a) => a.startsWith('blocklist.')),
    ).toEqual(['blocklist.create', 'blocklist.enable', 'blocklist.refresh', 'blocklist.disable', 'blocklist.delete']);
  });

  it('stays off and keeps the error when the download fails', async () => {
    await start({});
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 404 }));
    const { blocklist } = await call('POST', '', { name: 'Drop', url: LIST_URL });
    expect((await call('PATCH', `/${blocklist.id}`, { enabled: true })).code).toBe('UNAVAILABLE');
    expect((await call('GET', '')).blocklists[0]).toMatchObject({
      enabled: false,
      lastError: 'The list answered HTTP 404',
    });
  });

  it('refuses other URLs and API tokens', async () => {
    await start({});
    expect((await call('POST', '', { name: 'x', url: 'file:///etc/passwd' })).code).toBe('VALIDATION');
    const { secret } = await app
      .inject({
        method: 'POST',
        url: '/api/tokens',
        headers: { ...ORIGIN, cookie },
        payload: { name: 't', scopes: ['admin'] },
      })
      .then((r) => r.json().result);
    const res = await app.inject({
      method: 'POST',
      url: '/api/hosts/1/blocklists',
      headers: { authorization: `Bearer ${secret}` },
      payload: { name: 'x', url: LIST_URL },
    });
    expect(res.json().result.code).toBe('FORBIDDEN');
  });

  describe('manual list', () => {
    const add = (text: string, extra: object = {}) => call('POST', '/manual/entries', { text, ...extra });
    const actions = () =>
      app.db
        .select()
        .from(auditLog)
        .all()
        .map((a) => [a.action, a.target]);

    it('adds checked entries to the firewall at once, then removes them one by one', async () => {
      const addToBlocklist = vi.fn(async () => {});
      const removeFromBlocklist = vi.fn(async () => {});
      await start({ addToBlocklist, removeFromBlocklist });
      expect((await call('GET', '/manual')).blocklist).toBeNull();

      const first = await add('203.0.113.7', { comment: 'scanner' });
      expect(first).toMatchObject({ added: 1, already: 0, refused: [], refusedTotal: 0 });
      const { blocklist } = await call('GET', '/manual');
      expect(blocklist).toMatchObject({ kind: 'manual', enabled: true, entries: 1, url: '' });
      const set = `bvr-bl-${blocklist.id}`;
      expect(addToBlocklist).toHaveBeenLastCalledWith(set, ['203.0.113.7']);

      // A pasted list: normalized, deduplicated, the bad ones said why
      const pasted = await add(
        '# from a report\n203.0.113.7, 198.51.100.9/24; 198.51.100.0/24\n10.0.0.1 2001:db8::1 9.0.0.0/7 nope',
      );
      expect(pasted).toMatchObject({ added: 1, already: 1, refusedTotal: 4 });
      expect(pasted.refused).toEqual([
        { entry: '10.0.0.1', problem: 'protected' },
        { entry: '2001:db8::1', problem: 'invalid' },
        { entry: '9.0.0.0/7', problem: 'tooWide' },
        { entry: 'nope', problem: 'invalid' },
      ]);
      expect(addToBlocklist).toHaveBeenLastCalledWith(set, ['198.51.100.0/24']);

      const listed = await call('GET', '/manual');
      expect(listed.entries).toMatchObject([
        { entry: '198.51.100.0/24', comment: null, addedBy: 'admin' },
        { entry: '203.0.113.7', comment: 'scanner' },
      ]);
      expect((await call('GET', '/manual?search=scann')).entries).toHaveLength(1);

      const held = await app
        .inject({ method: 'GET', url: '/api/hosts/1/ips/198.51.100.42/blocklists', headers: { ...ORIGIN, cookie } })
        .then((r) => r.json().result);
      expect(held.entries).toMatchObject([{ entry: '198.51.100.0/24' }]);

      const id = listed.entries[0].id;
      expect((await call('DELETE', `/manual/entries/${id}`)).ok).toBe(true);
      expect(removeFromBlocklist).toHaveBeenCalledWith(set, ['198.51.100.0/24']);
      expect((await call('DELETE', `/manual/entries/${id}`)).code).toBe('NOT_FOUND');
      expect((await call('GET', '/manual')).blocklist.entries).toBe(1);
      expect(actions().filter(([a]) => a?.startsWith('blocklist.'))).toEqual([
        ['blocklist.add', '203.0.113.7'],
        ['blocklist.add', '198.51.100.0/24'],
        ['blocklist.remove', '198.51.100.0/24'],
      ]);
    });

    it('keeps entries of a list turned off in the database, loaded when it is turned on', async () => {
      const addToBlocklist = vi.fn(async () => {});
      const loadBlocklist = vi.fn(async () => {});
      const dropBlocklist = vi.fn(async () => {});
      await start({ addToBlocklist, loadBlocklist, dropBlocklist });
      await add('203.0.113.7');
      const id = (await call('GET', '/manual')).blocklist.id;
      await call('PATCH', `/${id}`, { enabled: false });
      await add('198.51.100.9');
      expect(addToBlocklist).toHaveBeenCalledTimes(1);
      const on = await call('PATCH', `/${id}`, { enabled: true });
      expect(on.blocklist).toMatchObject({ enabled: true, entries: 2, lastError: '' });
      expect(loadBlocklist).toHaveBeenCalledWith(`bvr-bl-${id}`, ['203.0.113.7', '198.51.100.9']);
    });

    it('lets entries expire, out of the firewall and the database', async () => {
      const addToBlocklist = vi.fn(async () => {});
      const removeFromBlocklist = vi.fn(async () => {});
      await start({ addToBlocklist, removeFromBlocklist });
      await add('203.0.113.7 203.0.113.8', { expiresInDays: 1 });
      await add('198.51.100.9');
      const id = (await call('GET', '/manual')).blocklist.id;
      app.db
        .update(blocklistEntries)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(blocklistEntries.entry, '203.0.113.7'))
        .run();
      await expireManualEntries(app.db, app.connect);
      expect(removeFromBlocklist).toHaveBeenCalledWith(`bvr-bl-${id}`, ['203.0.113.7']);
      expect((await call('GET', '/manual')).entries.map((e: { entry: string }) => e.entry)).toEqual([
        '198.51.100.9',
        '203.0.113.8',
      ]);
      expect(actions().at(-1)).toEqual(['blocklist.expire', '203.0.113.7']);
    });

    it('is open to write tokens, not to read ones', async () => {
      await start({ addToBlocklist: async () => {} });
      const token = async (scopes: string[]) =>
        (
          await app
            .inject({
              method: 'POST',
              url: '/api/tokens',
              headers: { ...ORIGIN, cookie },
              payload: { name: scopes[0], scopes },
            })
            .then((r) => r.json().result)
        ).secret as string;
      const as = (secret: string) =>
        app
          .inject({
            method: 'POST',
            url: '/api/hosts/1/blocklists/manual/entries',
            headers: { authorization: `Bearer ${secret}` },
            payload: { text: '203.0.113.7' },
          })
          .then((r) => r.json().result);
      expect((await as(await token(['read']))).code).toBe('FORBIDDEN');
      expect((await as(await token(['write']))).added).toBe(1);
    });
  });
});
