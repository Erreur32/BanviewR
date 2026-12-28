import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webhooks } from './db/schema.ts';
import { noGeo } from './geoip.ts';
import { isActive, minuteIn, notifyAction, notifyBans, notifyEmbeddedStop, signature } from './notifications.ts';
import { buildTestApp, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
// Placeholder fixture, built at runtime so it never looks like a real webhook URL
const DISCORD = ['https://discord.com/api', 'webhooks', '123', 'secret-part'].join('/');
const NOW = Math.floor(Date.now() / 1000);

let app: FastifyInstance;
let cookie: string;
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 204 }));
const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

beforeEach(async () => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  app = await buildTestApp();
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('notify-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await app.close();
});

const asAdmin = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...ORIGIN, cookie }, payload });

describe('notification settings', () => {
  it('never sends the secret part back', async () => {
    const created = await asAdmin('POST', '/api/webhooks', { name: 'chat', kind: 'discord', target: DISCORD });
    expect(created.json().result.webhook).toMatchObject({ destination: 'https://discord.com', lastError: null });
    const list = await asAdmin('GET', '/api/webhooks');
    expect(list.body).not.toContain('secret-part');
  });

  it('checks the destination for its kind', async () => {
    const bad = [
      { name: 'a', kind: 'generic', target: 'file:///etc/passwd' },
      { name: 'b', kind: 'telegram', target: 'not-a-token', chatId: '42' },
      { name: 'c', kind: 'telegram', target: `123456:${'x'.repeat(35)}`, chatId: null },
    ];
    for (const body of bad) {
      expect((await asAdmin('POST', '/api/webhooks', body)).json().result.code).toBe('VALIDATION');
    }
  });

  it('refuses API tokens', async () => {
    const token = await asAdmin('POST', '/api/tokens', { name: 't', scopes: ['admin'] });
    const res = await app.inject({
      method: 'GET',
      url: '/api/webhooks',
      headers: { authorization: `Bearer ${token.json().result.secret}` },
    });
    expect(res.json().result.code).toBe('FORBIDDEN');
  });

  it('reports a failed test send', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    const { webhook } = (await asAdmin('POST', '/api/webhooks', { name: 'x', kind: 'generic', target: DISCORD })).json()
      .result;
    const res = (await asAdmin('POST', `/api/webhooks/${webhook.id}/test`)).json().result;
    expect(res).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    expect((await asAdmin('GET', '/api/webhooks')).json().result.webhooks[0].lastError).toBe('HTTP 500');
  });

  it('tests the form before saving, storing nothing', async () => {
    const draft = { name: 'draft', kind: 'generic', target: 'https://hooks.example/x', signed: true };
    // A 204 must have no body at all: the shared mock's '' makes fetch throw
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect((await asAdmin('POST', '/api/webhooks/test', draft)).json().result).toEqual({ ok: true });
    expect(sentBodies()).toEqual([{ event: 'test' }]);
    // Unsigned: no key exists yet
    expect(fetchMock.mock.calls[0][1]?.headers).not.toHaveProperty('x-banviewr-signature');
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    expect((await asAdmin('POST', '/api/webhooks/test', draft)).json().result).toMatchObject({ ok: false });
    expect((await asAdmin('GET', '/api/webhooks')).json().result.webhooks).toEqual([]);
  });
});

describe('notification sending', () => {
  const add = (values: Partial<typeof webhooks.$inferInsert>) =>
    app.db
      .insert(webhooks)
      .values({ name: 'n', kind: 'discord', target: DISCORD, ...values })
      .run();
  const ban = (ip: string, bannedAt: number) => ({ ip, jail: 'sshd', bannedAt, bantime: 600, failures: 3 });

  it('sends recent bans only, without mentions', async () => {
    add({});
    add({ enabled: false });
    add({ onBans: false });
    notifyBans(app.db, noGeo, 1, [ban('203.0.113.1', NOW - 86400), ban('203.0.113.2', NOW)]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const [body] = sentBodies();
    expect(body.content).toContain('203.0.113.2');
    expect(body.content).not.toContain('203.0.113.1');
    expect(body.allowed_mentions).toEqual({ parse: [] });
  });

  it('sends manual actions only where asked, with who did it', async () => {
    add({});
    add({ onActions: true, onBans: false });
    const caller = { principal: { kind: 'user', id: 1, name: 'alice' } as never, ip: '127.0.0.1' };
    notifyAction(app.db, caller, { hostId: 1, action: 'unban', target: '203.0.113.9', jail: 'sshd' });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(sentBodies()[0].content).toBe('BanviewR local: alice unban 203.0.113.9 in sshd');
  });

  it('tells the problem destinations when a host fail2ban stopped the embedded one', async () => {
    add({ onActions: true, onBans: true });
    add({ kind: 'generic', target: 'https://hooks.example/x', onProblems: true, onBans: false });
    notifyEmbeddedStop(app.db, { mode: 'external', reason: 'socket' });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(sentBodies()[0]).toEqual({ event: 'embedded', state: 'stopped', reason: 'HOST_FAIL2BAN', found: 'socket' });
  });

  it('sends nothing for a catch-up import', async () => {
    add({});
    notifyBans(app.db, noGeo, 1, [ban('203.0.113.1', NOW - 86400)]);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends JSON to a generic webhook, Telegram in plain text', async () => {
    add({ kind: 'generic', target: 'https://hooks.example/x' });
    add({ kind: 'telegram', target: `123456:${'x'.repeat(35)}`, chatId: '-100' });
    notifyBans(app.db, noGeo, 1, [ban('203.0.113.2', NOW)]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const bodies = sentBodies();
    expect(bodies).toContainEqual(
      expect.objectContaining({
        event: 'bans',
        instance: 'local',
        more: 0,
        bans: [expect.objectContaining({ ip: '203.0.113.2' })],
      }),
    );
    expect(bodies).toContainEqual(
      expect.objectContaining({ chat_id: '-100', text: expect.stringContaining('203.0.113.2') }),
    );
    expect(bodies.find((b) => b.chat_id)).not.toHaveProperty('parse_mode');
  });
});

describe('notification filters', () => {
  const add = (values: Partial<typeof webhooks.$inferInsert>) =>
    app.db
      .insert(webhooks)
      .values({ name: 'n', kind: 'generic', target: 'https://hooks.example.test/in', ...values })
      .run();
  const ban = (ip: string, jail: string) => ({ ip, jail, bannedAt: NOW, bantime: 600, failures: 3 });

  it('tells each channel about its own jails only', async () => {
    add({ jails: ['sshd'] });
    add({ jails: ['nginx-botsearch'] });
    notifyBans(app.db, noGeo, 1, [ban('203.0.113.1', 'sshd'), ban('203.0.113.2', 'recidive')]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(sentBodies()[0].bans.map((b: { ip: string }) => b.ip)).toEqual(['203.0.113.1']);
  });

  it('keeps quiet outside its hours, across midnight too', () => {
    const at = (iso: string) => new Date(iso);
    const day = { activeFrom: 8 * 60, activeTo: 22 * 60, timezone: 'Europe/Paris' };
    // 07:30 and 21:30 in Paris (UTC+1 in December)
    expect(isActive(day, at('2026-12-05T06:30:00Z'))).toBe(false);
    expect(isActive(day, at('2026-12-05T20:30:00Z'))).toBe(true);
    expect(isActive(day, at('2026-12-05T21:00:00Z'))).toBe(false);
    const night = { activeFrom: 22 * 60, activeTo: 7 * 60, timezone: 'UTC' };
    expect(isActive(night, at('2026-12-05T23:30:00Z'))).toBe(true);
    expect(isActive(night, at('2026-12-05T06:59:00Z'))).toBe(true);
    expect(isActive(night, at('2026-12-05T12:00:00Z'))).toBe(false);
    expect(isActive({ activeFrom: null, activeTo: null, timezone: 'UTC' })).toBe(true);
  });

  it('sends nothing outside the hours', async () => {
    // A window that never holds the current minute: one minute, an hour ago
    const now = minuteIn('UTC', new Date());
    const from = (now + 1380) % 1440;
    add({ activeFrom: from, activeTo: (from + 1) % 1440, timezone: 'UTC' });
    add({});
    notifyBans(app.db, noGeo, 1, [ban('203.0.113.1', 'sshd')]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  });

  it('checks the hours, the jails and the time zone', async () => {
    const base = { name: 'x', kind: 'generic', target: 'https://hooks.example.test/in' };
    for (const body of [
      { ...base, activeFrom: 480 },
      { ...base, activeFrom: 480, activeTo: 480 },
      { ...base, activeFrom: 480, activeTo: 1440 },
      { ...base, jails: ['../etc'] },
      { ...base, timezone: 'Mars/Olympus' },
      { ...base, kind: 'discord', target: DISCORD, signed: true },
    ]) {
      expect((await asAdmin('POST', '/api/webhooks', body)).json().result.code, JSON.stringify(body)).toBe(
        'VALIDATION',
      );
    }
    const { webhook } = (
      await asAdmin('POST', '/api/webhooks', {
        ...base,
        jails: ['sshd'],
        activeFrom: 1320,
        activeTo: 420,
        timezone: 'Europe/Paris',
      })
    ).json().result;
    expect(webhook).toMatchObject({ jails: ['sshd'], activeFrom: 1320, activeTo: 420, signed: false });
    expect((await asAdmin('PATCH', `/api/webhooks/${webhook.id}`, { activeFrom: 60 })).json().result.code).toBe(
      'VALIDATION',
    );
    const always = (await asAdmin('PATCH', `/api/webhooks/${webhook.id}`, { activeFrom: null, activeTo: null })).json()
      .result.webhook;
    expect(always).toMatchObject({ activeFrom: null, activeTo: null });
  });
});

describe('signed webhooks', () => {
  it('signs each request with a secret shown once, which the receiver can check', async () => {
    const created = (
      await asAdmin('POST', '/api/webhooks', {
        name: 'siem',
        kind: 'generic',
        target: 'https://hooks.example.test/in',
        signed: true,
      })
    ).json().result;
    expect(created.secret).toMatch(/^bvrw_[\w-]{43}$/);
    expect(created.webhook.signed).toBe(true);
    const list = await asAdmin('GET', '/api/webhooks');
    expect(list.body).not.toContain(created.secret);

    await asAdmin('POST', `/api/webhooks/${created.webhook.id}/test`);
    const [, init] = fetchMock.mock.calls[0] ?? [];
    const headers = init?.headers as Record<string, string>;
    const timestamp = Number(headers['x-banviewr-timestamp']);
    expect(Math.abs(timestamp - Date.now() / 1000)).toBeLessThan(5);
    expect(headers['x-banviewr-event']).toBe('test');
    expect(headers['x-banviewr-signature']).toBe(signature(created.secret, timestamp, String(init?.body)));
    // Checked the way a receiver would, with node's crypto only
    const expected = createHmac('sha256', created.secret).update(`${timestamp}.${init?.body}`).digest('hex');
    expect(headers['x-banviewr-signature']).toBe(`sha256=${expected}`);

    // A new secret replaces the old one; turned off, nothing is signed
    const renewed = (await asAdmin('POST', `/api/webhooks/${created.webhook.id}/secret`)).json().result;
    expect(renewed.secret).not.toBe(created.secret);
    const off = (await asAdmin('PATCH', `/api/webhooks/${created.webhook.id}`, { signed: false })).json().result;
    expect(off.webhook.signed).toBe(false);
    fetchMock.mockClear();
    await asAdmin('POST', `/api/webhooks/${created.webhook.id}/test`);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty('x-banviewr-signature');

    // Chat channels have no secret to set
    const chat = (await asAdmin('POST', '/api/webhooks', { name: 'chat', kind: 'discord', target: DISCORD })).json()
      .result;
    expect((await asAdmin('POST', `/api/webhooks/${chat.webhook.id}/secret`)).json().result.code).toBe('VALIDATION');
  });
});

describe('MQTT channel options', () => {
  const MQTT = 'mqtt://broker.lan:1883/banviewr/events';
  it('keeps the options, gives the old channels QoS 0, and refuses them elsewhere', async () => {
    const plain = (await asAdmin('POST', '/api/webhooks', { name: 'old', kind: 'mqtt', target: MQTT })).json().result;
    expect(plain.webhook.mqtt).toMatchObject({ qos: 0, retain: false, discovery: false });

    const options = { qos: 1, retain: true, clientId: 'bvr-mon', tls: 'verify', ca: null, discovery: true };
    const made = (
      await asAdmin('POST', '/api/webhooks', { name: 'ha', kind: 'mqtt', target: MQTT, mqtt: options })
    ).json().result;
    expect(made.webhook.mqtt).toEqual(options);

    const changed = (
      await asAdmin('PATCH', `/api/webhooks/${made.webhook.id}`, { mqtt: { ...options, retain: false } })
    ).json().result;
    expect(changed.webhook.mqtt.retain).toBe(false);

    const ca = { ...options, tls: 'ca', ca: null };
    expect((await asAdmin('PATCH', `/api/webhooks/${made.webhook.id}`, { mqtt: ca })).json().result.code).toBe(
      'VALIDATION',
    );
    const chat = (await asAdmin('POST', '/api/webhooks', { name: 'c', kind: 'discord', target: DISCORD })).json()
      .result;
    expect(chat.webhook.mqtt).toBeNull();
    expect((await asAdmin('PATCH', `/api/webhooks/${chat.webhook.id}`, { mqtt: options })).json().result.code).toBe(
      'VALIDATION',
    );
    const wrong = { name: 'c', kind: 'discord', target: DISCORD, mqtt: options };
    expect((await asAdmin('POST', '/api/webhooks', wrong)).json().result.code).toBe('VALIDATION');
  });
});
