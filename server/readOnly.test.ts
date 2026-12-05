import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blocklists, hosts } from './db/schema.ts';
import { embeddedBlock } from './embedded.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const sshd = {
  name: 'sshd',
  currentlyFailed: 0,
  totalFailed: 0,
  currentlyBanned: 0,
  totalBanned: 0,
  bannedIps: [],
  fileList: '',
};

let app: FastifyInstance;
let cookie: string;
afterEach(() => app.close());

const ban = vi.fn(async () => {});
const jailAction = vi.fn(async () => {});
const loadBlocklist = vi.fn(async () => ({ ipv6Error: null }));

async function start(readOnly: boolean) {
  ban.mockClear();
  jailAction.mockClear();
  app = await buildTestApp({
    readOnly,
    mcpWrite: true,
    connect: () =>
      fakeConnector({ ban, jailAction, loadBlocklist, listJails: async () => [sshd], jailConfigs: async () => [] }),
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('read-only-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
}

const send = (method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...ORIGIN, cookie }, payload }).then((r) => r.json().result);

describe('read-only mode', () => {
  it('says so in the health check, for the UI', async () => {
    await start(true);
    expect((await send('GET', '/api/health')).readOnly).toBe(true);
  });

  it('refuses bans and jail actions before fail2ban is asked, reads still work', async () => {
    await start(true);
    expect((await send('POST', '/api/hosts/1/jails/sshd/ban', { target: '203.0.113.7' })).code).toBe('READ_ONLY');
    expect((await send('POST', '/api/hosts/1/jails/sshd/unban', { target: '203.0.113.7' })).code).toBe('READ_ONLY');
    expect((await send('POST', '/api/hosts/1/jails/sshd/stop')).code).toBe('READ_ONLY');
    expect(ban).not.toHaveBeenCalled();
    expect(jailAction).not.toHaveBeenCalled();
    expect((await send('GET', '/api/hosts/1/jails')).jails).toHaveLength(1);
  });

  it('refuses blocklists, nothing stored', async () => {
    await start(true);
    const added = await send('POST', '/api/hosts/1/blocklists', { name: 'list', url: 'https://lists.example/ip.txt' });
    expect(added.code).toBe('READ_ONLY');
    expect(app.db.select().from(blocklists).all()).toEqual([]);
  });

  it('makes the connector itself refuse changes, for MCP and background tasks', async () => {
    await start(true);
    const host = app.db.select().from(hosts).get() as typeof hosts.$inferSelect;
    const connector = app.connect(host);
    await expect(connector.ban('sshd', '203.0.113.7')).rejects.toMatchObject({ code: 'READ_ONLY' });
    await expect(connector.loadBlocklist('bvr-bl-1', [], 'in')).rejects.toMatchObject({ code: 'READ_ONLY' });
    expect(loadBlocklist).not.toHaveBeenCalled();
    expect(await connector.listJails()).toHaveLength(1);
  });

  it('hides the MCP write tools even when MCP_WRITE is on', async () => {
    await start(true);
    expect(app.mcpWrite).toBe(false);
  });

  it('keeps the embedded fail2ban off, before any other reason', () => {
    const open = { inContainer: true, allowed: true, detection: { mode: 'none', reason: 'none' } } as const;
    expect(embeddedBlock({ ...open, readOnly: true })).toBe('READ_ONLY');
    expect(embeddedBlock({ ...open, inContainer: false, readOnly: true })).toBe('READ_ONLY');
    expect(embeddedBlock(open)).toBeNull();
  });

  it('changes nothing when off', async () => {
    await start(false);
    expect((await send('GET', '/api/health')).readOnly).toBe(false);
    expect((await send('POST', '/api/hosts/1/jails/sshd/ban', { target: '203.0.113.7' })).ok).toBe(true);
    expect(ban).toHaveBeenCalledTimes(1);
    expect(app.mcpWrite).toBe(true);
  });
});
