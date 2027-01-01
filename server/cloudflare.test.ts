import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BanRow } from '../shared/fail2ban.ts';
import { forgetIgnored, forgetWaits, syncTarget, waitsForLong } from './cloudflareSync.ts';
import { ACTIVE_BANS_MAX } from './connectors/sqliteReader.ts';
import { cloudflareTargets } from './db/schema.ts';
import { addUser, buildTestApp, fakeConnector, pw, TEST_ORIGIN } from './test-utils.ts';

// A Cloudflare account held in memory, behind fetch: nothing leaves the tests
const ACCOUNT = 'a'.repeat(32);
const TOKEN = ['fixture', 'token', 'for', 'tests'].join('_');
type Item = { id: string; value: string; comment: string };
let lists: { id: string; name: string; kind: string; num_items: number }[];
let items: Item[];
let rules: Item[];
let calls: string[];
let failing: number | null;
let validToken: string;
let nextId = 0;

const answer = (result: unknown, info?: object) =>
  Response.json({ success: true, errors: [], result, result_info: info });
async function fakeCloudflare(url: string | URL | Request, init?: RequestInit) {
  const { pathname, searchParams } = new URL(String(url));
  const path = pathname.replace('/client/v4', '');
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push(`${method} ${path}`);
  const wrong = !new Headers(init?.headers).get('authorization')?.endsWith(` ${validToken}`);
  if (failing || wrong) {
    const errors = [{ code: 10000, message: 'Authentication error' }];
    return Response.json({ success: false, errors, result: null }, { status: failing ?? 400 });
  }
  const base = `/accounts/${ACCOUNT}/rules/lists`;
  if (path === base && method === 'GET') return answer(lists);
  if (path === base) {
    const list = { id: 'list-new', name: body.name, kind: body.kind, num_items: 0 };
    lists.push(list);
    return answer(list);
  }
  if (path.startsWith(`${base}/bulk_operations/`)) return answer({ id: 'op', status: 'completed' });
  if (path.endsWith('/items')) {
    if (method === 'GET') {
      // Two pages, to follow the cursor
      const second = searchParams.get('cursor') === 'next';
      const half = Math.ceil(items.length / 2);
      const page = second ? items.slice(half) : items.slice(0, half);
      return answer(
        page.map((i) => ({ id: i.id, ip: i.value, comment: i.comment })),
        { cursors: second ? {} : { after: 'next' } },
      );
    }
    if (method === 'POST') for (const { ip, comment } of body) items.push({ id: `i${nextId++}`, value: ip, comment });
    else items = items.filter((i) => !body.items.some((d: { id: string }) => d.id === i.id));
    return answer({ operation_id: 'op' });
  }
  if (path.includes('/firewall/access_rules/rules')) {
    if (method === 'GET')
      return answer(
        rules
          .filter((r) => r.comment.includes(searchParams.get('notes') ?? ''))
          .map((r) => ({ id: r.id, mode: 'block', notes: r.comment, configuration: { value: r.value } })),
        { total_pages: 1 },
      );
    if (method === 'POST') rules.push({ id: `r${nextId++}`, value: body.configuration.value, comment: body.notes });
    else rules = rules.filter((r) => !path.endsWith(`/${r.id}`));
    return answer({});
  }
  return new Response('{}', { status: 404 });
}

let app: FastifyInstance;
let cookie: string;
let bans: BanRow[];
let offline: boolean;
const unbanned: string[] = [];
const ban = (ip: string, jail = 'npm-4xx', bantime = 3600): BanRow => ({
  ip,
  jail,
  bantime,
  bannedAt: new Date().toISOString(),
  failures: 3,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => ban(`198.51.100.${i + 1}`));

const connector = () =>
  fakeConnector({
    activeBans: async () => {
      if (offline) throw new Error('down');
      return bans;
    },
    listJails: async () => [{ name: 'npm-4xx' }] as never,
    jailSettings: async () => ({ ignoreip: ['203.0.113.50'] }) as never,
    bansSince: async () => [],
    unban: async (jail, target) => {
      unbanned.push(`${jail} ${target}`);
      bans = bans.filter((b) => b.ip !== target);
    },
  });

async function send(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, as = cookie) {
  const res = await app.inject({ method, url: `/api${url}`, headers: { ...TEST_ORIGIN, cookie: as }, payload });
  return res.json().result;
}
const body = (over: object = {}) => ({
  name: 'Main',
  method: 'list',
  scope: 'account',
  scopeId: ACCOUNT,
  token: TOKEN,
  listName: 'banviewr',
  sources: [{ hostId: 1, jails: ['npm-4xx'] }],
  ...over,
});
async function connection(over: object = {}) {
  const { target } = await send('POST', '/cloudflare', body(over));
  app.db.update(cloudflareTargets).set({ enabled: true }).where(eq(cloudflareTargets.id, target.id)).run();
  return target.id as number;
}
const rowOf = async (id: number) => (await send('GET', '/cloudflare')).targets.find((t: { id: number }) => t.id === id);
const values = () => items.map((i) => i.value).sort();

beforeEach(async () => {
  lists = [];
  items = [];
  rules = [];
  calls = [];
  failing = null;
  validToken = TOKEN;
  bans = [];
  offline = false;
  unbanned.length = 0;
  forgetIgnored();
  forgetWaits();
  vi.stubGlobal('fetch', vi.fn(fakeCloudflare));
  app = await buildTestApp({ connect: connector });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: TEST_ORIGIN,
    payload: { username: 'admin', password: pw('admin-password') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
});
afterEach(async () => {
  await app.close();
  vi.unstubAllGlobals();
});

describe('Cloudflare connection', () => {
  it('makes the list, starts disabled, never gives the token back', async () => {
    const { target } = await send('POST', '/cloudflare', body());
    expect(target).toMatchObject({ enabled: false, state: 'never', blocked: 0 });
    expect(lists[0]).toMatchObject({ name: 'banviewr', kind: 'ip' });
    bans = [ban('198.51.100.1')];
    await syncTarget(app, target.id);
    expect(items).toEqual([]);
    const audit = await send('GET', '/audit');
    expect(JSON.stringify([target, await send('GET', '/cloudflare'), audit])).not.toContain(TOKEN);
  });

  it('says why Cloudflare refused, and keeps nothing', async () => {
    failing = 403;
    const res = await send('POST', '/cloudflare', body());
    expect(res).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    expect(res.error).toContain('Authentication error');
    expect((await send('GET', '/cloudflare')).targets).toEqual([]);
  });

  it('is for admins only', async () => {
    const operator = await addUser(app, cookie, 'oscar', 'operator');
    expect(await send('GET', '/cloudflare', undefined, operator)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('tries the token with an address no one has, and leaves nothing', async () => {
    const id = await connection();
    expect(await send('POST', `/cloudflare/${id}/test`)).toEqual({ ok: true });
    expect(calls.some((c) => c.startsWith('POST') && c.endsWith('/items'))).toBe(true);
    expect(items).toEqual([]);
  });

  it('keeps the token that works when the new one is refused', async () => {
    const id = await connection();
    const sources = [{ hostId: 1, jails: ['npm-4xx', 'recidive'] }];
    // What a browser's saved password looks like, filled in on its own
    const res = await send('PATCH', `/cloudflare/${id}`, { sources, token: 'a-saved-password-fixture' });
    expect(res).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    expect((await rowOf(id)).sources).toEqual([{ hostId: 1, jails: ['npm-4xx'] }]);
    bans = [ban('198.51.100.1')];
    await syncTarget(app, id);
    expect((await rowOf(id)).state).toBe('ok');
    expect(values()).toEqual(['198.51.100.1']);
  });

  it('takes a new token once Cloudflare accepts it', async () => {
    const id = await connection();
    validToken = 'another_fixture_for_tests';
    expect(await send('PATCH', `/cloudflare/${id}`, { token: validToken })).toMatchObject({ target: { id } });
    bans = [ban('198.51.100.1')];
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.1']);
  });

  it('takes its own blocks back when removed, not the others', async () => {
    items = [{ id: 'other', value: '192.0.2.200', comment: 'mine' }];
    bans = [ban('198.51.100.1')];
    const id = await connection();
    await syncTarget(app, id);
    expect(items).toHaveLength(2);
    expect(await send('DELETE', `/cloudflare/${id}`)).toEqual({ ok: true });
    expect(values()).toEqual(['192.0.2.200']);
  });
});

describe('Cloudflare sync', () => {
  it('sends the chosen jails only, then the difference, then nothing', async () => {
    bans = [ban('198.51.100.1'), ban('2001:db8::7'), ban('198.51.100.9', 'sshd')];
    const id = await connection();
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.1', '2001:db8::7']);
    expect(await rowOf(id)).toMatchObject({ state: 'ok', blocked: 2, lastError: '' });

    calls.length = 0;
    await syncTarget(app, id);
    expect(calls).toEqual([]);

    bans = [ban('198.51.100.1'), ban('198.51.100.2')];
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.1', '198.51.100.2']);
  });

  it('never sends Cloudflare, a private, an allowed or a signed-in address', async () => {
    await addUser(app, cookie, 'bob', 'viewer');
    bans = [ban('172.68.1.1'), ban('192.168.1.4'), ban('203.0.113.50'), ban('127.0.0.1'), ban('198.51.100.1')];
    const id = await connection();
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.1']);
    expect((await rowOf(id)).skipped).toBe(4);
  });

  it('keeps the blocks of an instance that does not answer', async () => {
    bans = many(3);
    const id = await connection();
    await syncTarget(app, id);
    offline = true;
    await syncTarget(app, id);
    expect(items).toHaveLength(3);
    expect((await rowOf(id)).silentHosts).toEqual([1]);
  });

  it('lets the ended bans of an instance that does not answer go, keeps the running ones', async () => {
    bans = [ban('198.51.100.1', 'npm-4xx', 30), ban('198.51.100.2'), ban('198.51.100.3', 'npm-4xx', -1)];
    const id = await connection();
    await syncTarget(app, id);
    offline = true;
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.2', '198.51.100.3']);
    expect(await rowOf(id)).toMatchObject({ state: 'ok', blocked: 2, silentHosts: [1] });
  });

  it('paused, sends nothing new but lets the ended bans go', async () => {
    bans = [ban('198.51.100.1', 'npm-4xx', 30), ban('198.51.100.2'), ban('198.51.100.3', 'npm-4xx', -1)];
    const id = await connection();
    await syncTarget(app, id);
    await send('PATCH', `/cloudflare/${id}`, { enabled: false });
    bans = [ban('198.51.100.4')];
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.2', '198.51.100.3']);
    expect((await rowOf(id)).blocked).toBe(2);

    calls.length = 0;
    await syncTarget(app, id);
    expect(calls).toEqual([]);
  });

  it('says which instance has more running bans than it reads', async () => {
    bans = Array.from({ length: ACTIVE_BANS_MAX }, (_, i) => ban(`198.51.${100 + (i >> 8)}.${i & 255}`));
    const id = await connection();
    await syncTarget(app, id);
    expect((await rowOf(id)).cappedHosts).toEqual([1]);
    bans = many(3);
    await syncTarget(app, id);
    expect((await rowOf(id)).cappedHosts).toEqual([]);
  });

  it('holds a sudden mass removal until someone confirms it', async () => {
    bans = many(30);
    const id = await connection();
    await syncTarget(app, id);
    bans = [];
    await syncTarget(app, id);
    expect(items).toHaveLength(30);
    expect(await rowOf(id)).toMatchObject({ state: 'held', held: 30 });
    await send('POST', `/cloudflare/${id}/sync`, { confirm: true });
    expect(items).toEqual([]);
    expect(await rowOf(id)).toMatchObject({ state: 'ok', held: 0, blocked: 0 });
  });

  it('lets bans that ended go, however many', async () => {
    bans = many(30).map((b) => ({ ...b, bantime: 30 }));
    const id = await connection();
    await syncTarget(app, id);
    bans = [];
    await syncTarget(app, id);
    expect(items).toEqual([]);
  });

  it('leaves what it did not put there, the same address included', async () => {
    items = [{ id: 'other', value: '198.51.100.1', comment: 'by hand' }];
    bans = [ban('198.51.100.1')];
    const id = await connection();
    await syncTarget(app, id);
    expect(items).toEqual([{ id: 'other', value: '198.51.100.1', comment: 'by hand' }]);
  });

  it('warns close to the limit, and stops at it', async () => {
    lists = [{ id: 'l0', name: 'other', kind: 'ip', num_items: 9_998 }];
    bans = many(4);
    const id = await connection();
    await syncTarget(app, id);
    expect(items).toHaveLength(2);
    expect((await rowOf(id)).state).toBe('full');
  });

  it('says an error, then catches up', async () => {
    const id = await connection();
    bans = [ban('198.51.100.1')];
    failing = 403;
    await syncTarget(app, id);
    expect((await rowOf(id)).state).toBe('error');
    failing = null;
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.1']);
    expect((await rowOf(id)).state).toBe('ok');
  });

  it('waits when asked to slow down, and only tells when it lasts', async () => {
    const id = await connection();
    bans = [ban('198.51.100.1')];
    failing = 429;
    await syncTarget(app, id);
    expect(await rowOf(id)).toMatchObject({ state: 'waiting', lastError: '' });
    expect(waitsForLong(id)).toBe(false);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 16 * 60_000);
    expect(waitsForLong(id)).toBe(true);
    clock.mockRestore();
    failing = null;
    await syncTarget(app, id);
    expect(values()).toEqual(['198.51.100.1']);
    expect((await rowOf(id)).state).toBe('ok');
    expect(waitsForLong(id)).toBe(false);
  });

  it('unblocks in fail2ban and at Cloudflare', async () => {
    bans = [ban('198.51.100.1'), ban('198.51.100.2')];
    const id = await connection();
    await syncTarget(app, id);
    expect(await send('POST', `/cloudflare/${id}/unblock`, { entry: '198.51.100.1' })).toEqual({ ok: true });
    expect(unbanned).toEqual(['npm-4xx 198.51.100.1']);
    expect(values()).toEqual(['198.51.100.2']);
    await send('PATCH', `/cloudflare/${id}`, { enabled: false });
    expect(await send('POST', `/cloudflare/${id}/unblock`, { entry: '198.51.100.2' })).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
  });

  it('works with access rules on one zone', async () => {
    rules = [{ id: 'other', value: '192.0.2.200', comment: 'mine' }];
    bans = [ban('198.51.100.1'), ban('2001:db8::7')];
    const id = await connection({ method: 'rules', scope: 'zone' });
    await syncTarget(app, id);
    expect(lists).toEqual([]);
    expect(rules.map((r) => r.value)).toEqual(['192.0.2.200', '198.51.100.1', '2001:db8::7']);
    expect(calls.at(-1)).toContain(`/zones/${ACCOUNT}/`);
    bans = [];
    await syncTarget(app, id);
    expect(rules.map((r) => r.value)).toEqual(['192.0.2.200']);
  });
});
