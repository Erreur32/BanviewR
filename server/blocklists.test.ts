import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLOCKLIST_PRESETS } from '../shared/blocklists.ts';
import { readResolvers } from './blocklistGuards.ts';
import {
  copyAt,
  loadBlocklist as loadBlocklist_,
  maskListUrl,
  parseBlocklist,
  recheckBlocklist,
  recheckBlocklists,
} from './blocklists.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import { auditLog, blocklistEntries, blocklists, sessions } from './db/schema.ts';
import { AppError } from './errors.ts';
import { expireManualEntries } from './manualBlocklist.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const LIST_URL = 'https://lists.example.test/drop.txt';

describe('maskListUrl', () => {
  it.each([
    ['https://lists.example.test/drop.txt', 'https://lists.example.test/drop.txt'],
    ['https://lists.example.test:8443/a/ipv4.txt', 'https://lists.example.test:8443/a/ipv4.txt'],
    ['https://lists.example.test/get?key=fixture1&list=all', 'https://lists.example.test/get?key=***&list=***'],
    ['https://lists.example.test/get?fixture1', 'https://lists.example.test/get?***'],
    ['https://lists.example.test/get#fixture1', 'https://lists.example.test/get#***'],
    ['https://user:fixture1@lists.example.test/drop.txt', 'https://***@lists.example.test/drop.txt'],
    ['https://fixture1@lists.example.test/drop.txt', 'https://***@lists.example.test/drop.txt'],
    ['https://lists.example.test/feed/0123456789abcdef0123/ip.txt', 'https://lists.example.test/feed/***/ip.txt'],
    ['https://lists.example.test/0123456789abcdef0123.txt', 'https://lists.example.test/***'],
    ['https://lists.example.test/0123-4567-89ab-cdef-0123/ip', 'https://lists.example.test/***/ip'],
    ['not a url', '***'],
    ['', ''],
  ])('%s', (url, shown) => {
    expect(maskListUrl(url)).toBe(shown);
  });

  it('shows the public lists offered in the form as they are', () => {
    for (const { url } of BLOCKLIST_PRESETS) expect(maskListUrl(url)).toBe(url);
  });
});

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
      entries: ['203.0.113.7', '198.51.100.0/24', '192.0.2.9', '2001:db8::1', '203.0.113.8'],
      entries6: 1,
      skipped: 0,
    });
  });

  it('leaves out private ranges, signed-in users and networks too wide', () => {
    const text = ['10.1.2.3', '192.168.0.0/16', '172.0.0.0/8', '100.0.0.0/6', '198.51.100.0/24', '203.0.113.7'].join(
      '\n',
    );
    expect(parseBlocklist(text, ['::ffff:198.51.100.9'])).toEqual({
      entries: ['203.0.113.7'],
      entries6: 0,
      skipped: 5,
    });
  });

  it("never holds the machine's DNS servers", () => {
    const dir = mkdtempSync(join(tmpdir(), 'bvr-dns-'));
    try {
      writeFileSync(join(dir, 'resolv.conf'), '# x\nnameserver 9.9.9.9\nnameserver  2620:fe::fe\nsearch lan\n');
      expect(readResolvers(join(dir, 'resolv.conf'))).toEqual(['9.9.9.9', '2620:fe::fe']);
      expect(parseBlocklist('9.9.9.0/24\n2620:fe::/48\n203.0.113.7', [])).toMatchObject({
        entries: ['203.0.113.7'],
        skipped: 2,
      });
    } finally {
      readResolvers();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads IPv6 the same way, written as the firewall writes it', () => {
    const text = [
      '2001:DB8:0:0::/32 ; SBL9',
      '2001:db8:0:0:0:0:0:7',
      'fe80::1',
      'fd00::/8',
      '2a00::/12',
      '2a01:4f8::9',
      '::ffff:203.0.113.9',
    ].join('\n');
    expect(parseBlocklist(text, ['2a01:4f8::9'])).toEqual({
      entries: ['2001:db8::/32', '2001:db8::7', '203.0.113.9'],
      entries6: 2,
      // link-local, unique local, wider than /20, a signed-in user
      skipped: 4,
    });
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
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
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
    expect(loadBlocklist).toHaveBeenCalledWith(`bvr-bl-${blocklist.id}`, ['203.0.113.7'], 'in');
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

  it('leaves out of a downloaded list what the jails never ban, Cloudflare and the public DNS servers', async () => {
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
    await start({
      loadBlocklist,
      listJails: async () => [{ name: 'sshd' }] as Awaited<ReturnType<Fail2banConnector['listJails']>>,
      jailSettings: async () =>
        ({ ignoreip: ['192.0.2.0/24', 'office.example.org'] }) as Awaited<
          ReturnType<Fail2banConnector['jailSettings']>
        >,
    });
    // An allowed address, one of Cloudflare's proxies, Google's resolver, and one to block
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('192.0.2.44\n104.16.1.1\n8.8.8.8\n203.0.113.7\n')),
    );
    const { blocklist } = await call('POST', '', { name: 'Drop', url: LIST_URL });
    const on = await call('PATCH', `/${blocklist.id}`, { enabled: true });
    expect(on.blocklist).toMatchObject({ entries: 1, skipped: 3 });
    expect(loadBlocklist).toHaveBeenCalledWith(`bvr-bl-${blocklist.id}`, ['203.0.113.7'], 'in');
  });

  it("never gives back a key in a list's address, nor writes it to the audit log, but downloads with it", async () => {
    const key = 'fixture-list-key';
    const url = `${LIST_URL}?key=${key}`;
    await start({ loadBlocklist: vi.fn(async () => ({ ipv6Error: null as string | null })) });
    const fetchMock = vi.fn(async () => new Response('203.0.113.7\n'));
    vi.stubGlobal('fetch', fetchMock);
    const made = await call('POST', '', { name: 'Keyed', url });
    expect(made.blocklist.url).toBe(`${LIST_URL}?key=***`);
    const on = await call('PATCH', `/${made.blocklist.id}`, { enabled: true });
    const refreshed = await call('POST', `/${made.blocklist.id}/refresh`);
    const listed = await call('GET', '');
    expect(fetchMock).toHaveBeenCalledWith(url, expect.anything());
    expect(JSON.stringify([made, on, refreshed, listed, app.db.select().from(auditLog).all()])).not.toContain(key);
  });

  it('moves the rules of a loaded list to another direction, and says when IPv6 could not load', async () => {
    const loadBlocklist = vi.fn(async () => ({
      ipv6Error: 'IPv6 part not loaded: ip6tables -I failed' as string | null,
    }));
    const setBlocklistDirection = vi.fn(async () => ({ families: 1, restored: 0 }));
    await start({ loadBlocklist, setBlocklistDirection });
    vi.stubGlobal('fetch', async () => new Response('203.0.113.7\n2001:db8::7\n'));
    const { blocklist } = await call('POST', '', { name: 'Both', url: LIST_URL, direction: 'out' });
    expect(blocklist.direction).toBe('out');
    // Off: only the setting changes
    expect((await call('PATCH', `/${blocklist.id}`, { direction: 'both' })).blocklist.direction).toBe('both');
    expect(setBlocklistDirection).not.toHaveBeenCalled();
    const on = await call('PATCH', `/${blocklist.id}`, { enabled: true });
    expect(loadBlocklist).toHaveBeenCalledWith(`bvr-bl-${blocklist.id}`, ['203.0.113.7', '2001:db8::7'], 'both');
    expect(on.blocklist).toMatchObject({
      entries: 1,
      entries6: 0,
      skipped: 1,
      lastError: 'IPv6 part not loaded: ip6tables -I failed',
    });
    expect((await call('PATCH', `/${blocklist.id}`, { direction: 'in' })).blocklist.direction).toBe('in');
    expect(setBlocklistDirection).toHaveBeenCalledWith(`bvr-bl-${blocklist.id}`, 'in');
    expect((await call('PATCH', `/${blocklist.id}`, {})).code).toBe('VALIDATION');
  });

  it('keeps the last download, loaded at start when recent or when the site does not answer', async () => {
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
    await start({ loadBlocklist, dropBlocklist: async () => {} });
    vi.stubGlobal('fetch', async () => new Response('203.0.113.7\n'));
    const { blocklist } = await call('POST', '', { name: 'Copy', url: LIST_URL });
    const on = await call('PATCH', `/${blocklist.id}`, { enabled: true });
    expect(on.blocklist.copyAt).not.toBeNull();
    const row = () =>
      app.db.select().from(blocklists).where(eq(blocklists.id, blocklist.id)).get() as typeof blocklists.$inferSelect;
    const host = app.connect({ id: 1 } as never);

    // Recent copy: the site is not asked again
    const offline = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', offline);
    await loadBlocklist_(app.db, host, row(), [], 'start');
    expect(offline).not.toHaveBeenCalled();
    expect(row().lastError).toBe('');

    // Old copy and no network: loaded anyway, and said so
    const old = new Date(Date.now() - 7 * 3600_000);
    utimesSync(join(process.env.DATA_DIR ?? '', 'blocklists', `bl-${blocklist.id}.txt.gz`), old, old);
    await loadBlocklist_(app.db, host, row(), [], 'start');
    expect(offline).toHaveBeenCalledTimes(1);
    expect(row().lastError).toMatch(/^Download failed: loaded the local copy of /);
    expect(loadBlocklist).toHaveBeenLastCalledWith(`bvr-bl-${blocklist.id}`, ['203.0.113.7'], 'in');

    // Deleted with its list
    await call('DELETE', `/${blocklist.id}`);
    expect(copyAt(blocklist.id)).toBeNull();
  });

  it('puts back the rules of a loaded list the firewall lost, and says nothing when they are there', async () => {
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
    const setBlocklistDirection = vi.fn(async () => ({ families: 1, restored: 0 }));
    await start({ loadBlocklist, setBlocklistDirection });
    vi.stubGlobal('fetch', async () => new Response('203.0.113.7\n'));
    const { blocklist } = await call('POST', '', { name: 'Rules', url: LIST_URL });
    await call('PATCH', `/${blocklist.id}`, { enabled: true });
    const row = () =>
      app.db.select().from(blocklists).where(eq(blocklists.id, blocklist.id)).get() as typeof blocklists.$inferSelect;
    const host = app.connect({ id: 1 } as never);

    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('ok');
    expect(setBlocklistDirection).toHaveBeenLastCalledWith(`bvr-bl-${blocklist.id}`, 'in');

    // The firewall was reloaded: the set is there, its two rules are gone
    setBlocklistDirection.mockResolvedValueOnce({ families: 1, restored: 2 });
    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('restored');
    expect(loadBlocklist).toHaveBeenCalledTimes(1);
    expect(row().lastError).toBe('');
  });

  it('loads a list again from its local copy when its set is gone from the firewall', async () => {
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
    const setBlocklistDirection = vi.fn(async () => ({ families: 2, restored: 0 }));
    await start({ loadBlocklist, setBlocklistDirection });
    vi.stubGlobal('fetch', async () => new Response('203.0.113.7\n2001:db8::7\n'));
    const { blocklist } = await call('POST', '', { name: 'Gone', url: LIST_URL });
    await call('PATCH', `/${blocklist.id}`, { enabled: true });
    const row = () =>
      app.db.select().from(blocklists).where(eq(blocklists.id, blocklist.id)).get() as typeof blocklists.$inferSelect;
    const host = app.connect({ id: 1 } as never);
    const offline = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', offline);

    // Both sets gone (ipset flushed, machine's firewall rebuilt)
    setBlocklistDirection.mockResolvedValueOnce({ families: 0, restored: 0 });
    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('reloaded');
    expect(loadBlocklist).toHaveBeenCalledTimes(2);
    expect(loadBlocklist).toHaveBeenLastCalledWith(`bvr-bl-${blocklist.id}`, ['203.0.113.7', '2001:db8::7'], 'in');
    expect(offline).not.toHaveBeenCalled();

    // The IPv6 set alone is gone
    setBlocklistDirection.mockResolvedValueOnce({ families: 1, restored: 0 });
    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('reloaded');
    expect(loadBlocklist).toHaveBeenCalledTimes(3);

    // An agent from before this check cannot tell: nothing is loaded again
    setBlocklistDirection.mockResolvedValueOnce(null as never);
    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('ok');
    expect(loadBlocklist).toHaveBeenCalledTimes(3);
  });

  it('keeps the error on the list when its rules cannot be put back, and clears it once they are', async () => {
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
    const setBlocklistDirection = vi.fn(async () => ({ families: 1, restored: 0 }));
    await start({ loadBlocklist, setBlocklistDirection });
    vi.stubGlobal('fetch', async () => new Response('203.0.113.7\n'));
    const { blocklist } = await call('POST', '', { name: 'Broken', url: LIST_URL });
    await call('PATCH', `/${blocklist.id}`, { enabled: true });
    const row = () =>
      app.db.select().from(blocklists).where(eq(blocklists.id, blocklist.id)).get() as typeof blocklists.$inferSelect;
    const host = app.connect({ id: 1 } as never);

    setBlocklistDirection.mockRejectedValueOnce(new AppError('UNAVAILABLE', 'iptables -I failed: permission denied'));
    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('failed');
    expect(row().lastError).toBe('Not in force in the firewall: iptables -I failed: permission denied');
    expect((await call('GET', '')).blocklists[0].lastError).toBe(row().lastError);

    expect(await recheckBlocklist(app.db, host, row(), [])).toBe('ok');
    expect(row().lastError).toBe('');
  });

  it('looks at every list turned on in one round, and leaves the others alone', async () => {
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
    const setBlocklistDirection = vi.fn(async () => ({ families: 1, restored: 1 }));
    await start({ loadBlocklist, setBlocklistDirection, dropBlocklist: async () => {} });
    vi.stubGlobal('fetch', async () => new Response('203.0.113.7\n'));
    const on = (await call('POST', '', { name: 'On', url: LIST_URL })).blocklist;
    await call('PATCH', `/${on.id}`, { enabled: true });
    await call('POST', '', { name: 'Off', url: 'https://lists.example.test/other.txt' });

    expect(await recheckBlocklists(app)).toEqual({ ok: 0, restored: 1, reloaded: 0, failed: 0 });
    expect(setBlocklistDirection).toHaveBeenCalledTimes(1);
    expect(setBlocklistDirection).toHaveBeenCalledWith(`bvr-bl-${on.id}`, 'in');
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
      expect(addToBlocklist).toHaveBeenLastCalledWith(set, ['203.0.113.7'], 'in');

      // A pasted list: normalized, deduplicated, the bad ones said why
      const pasted = await add(
        '# from a report\n203.0.113.7, 198.51.100.9/24; 198.51.100.0/24\n10.0.0.1 fe80::1 9.0.0.0/7 nope',
      );
      expect(pasted).toMatchObject({ added: 1, already: 1, refusedTotal: 4 });
      expect(pasted.refused).toEqual([
        { entry: '10.0.0.1', problem: 'protected' },
        { entry: 'fe80::1', problem: 'protected' },
        { entry: '9.0.0.0/7', problem: 'tooWide' },
        { entry: 'nope', problem: 'invalid' },
      ]);
      expect(addToBlocklist).toHaveBeenLastCalledWith(set, ['198.51.100.0/24'], 'in');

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

    it('takes IPv6 too, counted apart', async () => {
      const addToBlocklist = vi.fn(async () => {});
      await start({ addToBlocklist });
      const done = await add('2001:db8::7\n2001:DB8:1::/48\n203.0.113.7\nfc00::1\n2001:db8::/16');
      expect(done).toMatchObject({ added: 3, refusedTotal: 2 });
      expect(addToBlocklist).toHaveBeenLastCalledWith(
        expect.any(String),
        ['2001:db8::7', '2001:db8:1::/48', '203.0.113.7'],
        'in',
      );
      expect((await call('GET', '/manual')).blocklist).toMatchObject({ entries: 3, entries6: 2 });
    });

    it('keeps entries of a list turned off in the database, loaded when it is turned on', async () => {
      const addToBlocklist = vi.fn(async () => {});
      const loadBlocklist = vi.fn(async () => ({ ipv6Error: null as string | null }));
      const dropBlocklist = vi.fn(async () => {});
      await start({ addToBlocklist, loadBlocklist, dropBlocklist });
      await add('203.0.113.7');
      const id = (await call('GET', '/manual')).blocklist.id;
      await call('PATCH', `/${id}`, { enabled: false });
      await add('198.51.100.9');
      expect(addToBlocklist).toHaveBeenCalledTimes(1);
      const on = await call('PATCH', `/${id}`, { enabled: true });
      expect(on.blocklist).toMatchObject({ enabled: true, entries: 2, lastError: '' });
      expect(loadBlocklist).toHaveBeenCalledWith(`bvr-bl-${id}`, ['203.0.113.7', '198.51.100.9'], 'in');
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
