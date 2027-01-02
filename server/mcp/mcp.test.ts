import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PENDING_MAX } from '../approvals.ts';
import type { Fail2banConnector } from '../connectors/connector.ts';
import { serverOnlyConnector } from '../connectors/serverOnly.ts';
import { approvals, auditLog, banEvents, hosts, sessions } from '../db/schema.ts';
import { buildTestApp, fakeConnector, pw } from '../test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };

let app: FastifyInstance;
let cookie: string;
let client: Client | undefined;
let url: URL;

// A real HTTP round trip with the SDK client: the transport is what can break
async function start(overrides: Partial<Fail2banConnector> = {}, mcpWrite = false) {
  app = await buildTestApp({ connect: () => fakeConnector(overrides), mcpWrite });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('mcp-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  url = new URL(`${await app.listen({ port: 0, host: '127.0.0.1' })}/api/mcp`);
}

async function token(body: object) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/tokens',
    headers: { ...ORIGIN, cookie },
    payload: { name: 'agent', ...body },
  });
  return res.json().result.secret as string;
}

async function connect(secret: string) {
  client = new Client({ name: 'test', version: '1' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { authorization: `Bearer ${secret}` } },
  });
  await client.connect(transport);
  return client;
}

const call = async (name: string, args: Record<string, unknown>) => {
  const res = await (client as Client).callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]?.text ?? '';
  return res.isError ? { error: text } : JSON.parse(text);
};
const toolNames = async () => (await (client as Client).listTools()).tools.map((t) => t.name);

afterEach(async () => {
  await client?.close();
  client = undefined;
  await app.close();
});

describe('MCP over HTTP', () => {
  it('serves read tools to a read token, without the write ones', async () => {
    await start({ activeBans: async () => [] }, true);
    await connect(await token({ scopes: ['read'] }));
    const names = await toolNames();
    expect(names).toContain('active_bans');
    expect(names).not.toContain('ban');
    expect(await call('active_bans', { hostId: 1 })).toEqual({ bans: [] });
    expect((await call('list_instances', {})).instances[0]).toMatchObject({ id: 1, name: 'local' });
  });

  it('hides write tools while the switch is off, even from a write token', async () => {
    await start();
    await connect(await token({ scopes: ['write'] }));
    expect(await toolNames()).not.toContain('ban');
  });

  it('bans through the same audit log as the API, at once for a token allowed to', async () => {
    const ban = vi.fn(async () => {});
    await start({ ban }, true);
    await connect(await token({ scopes: ['write'], mcpDirectWrite: true }));
    expect(await call('ban', { hostId: 1, jail: 'sshd', target: '203.0.113.7' })).toEqual({ ok: true });
    expect(ban).toHaveBeenCalledWith('sshd', '203.0.113.7', 'token agent from 127.0.0.1');
    expect(app.db.select().from(auditLog).all().at(-1)).toMatchObject({
      action: 'jail.ban',
      actorType: 'token',
      actorName: 'agent',
      hostId: 1,
      ok: true,
    });
  });

  it('waits for a person to approve a change, who runs it as theirs', async () => {
    const ban = vi.fn(async () => {});
    const jailAction = vi.fn(async () => {});
    await start({ ban, jailAction }, true);
    const secret = await token({ scopes: ['write'] });
    await connect(secret);
    const asked = await call('ban', { hostId: 1, jail: 'sshd', target: '203.0.113.7', reason: 'brute force on ssh' });
    expect(asked).toMatchObject({ ok: true, status: 'pending' });
    expect(ban).not.toHaveBeenCalled();
    const stop = await call('jail_action', { hostId: 1, jail: 'sshd', action: 'stop' });

    // The token can follow it, never decide it
    expect(await call('approval_status', { approvalId: asked.approvalId })).toMatchObject({ status: 'pending' });
    const byToken = await app.inject({
      method: 'POST',
      url: `/api/approvals/${asked.approvalId}/approve`,
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(byToken.json().result.code).toBe('FORBIDDEN');

    const asAdmin = (method: 'GET' | 'POST', url: string) =>
      app.inject({ method, url, headers: { ...ORIGIN, cookie } }).then((r) => r.json().result);
    const { approvals } = await asAdmin('GET', '/api/approvals');
    expect(approvals).toMatchObject([
      { id: stop.approvalId, action: 'stop', jail: 'sshd', target: null, tokenName: 'agent' },
      { id: asked.approvalId, action: 'ban', target: '203.0.113.7', reason: 'brute force on ssh', hostName: 'local' },
    ]);
    expect((await asAdmin('POST', `/api/approvals/${asked.approvalId}/approve`)).ok).toBe(true);
    expect(ban).toHaveBeenCalledWith('sshd', '203.0.113.7', 'user admin from 127.0.0.1');
    expect((await asAdmin('POST', `/api/approvals/${asked.approvalId}/approve`)).code).toBe('CONFLICT');
    expect((await asAdmin('POST', `/api/approvals/${stop.approvalId}/refuse`)).ok).toBe(true);
    expect(jailAction).not.toHaveBeenCalled();
    expect(await call('approval_status', { approvalId: asked.approvalId })).toMatchObject({
      status: 'approved',
      decidedBy: 'admin',
    });
    expect(await call('approval_status', { approvalId: stop.approvalId })).toMatchObject({ status: 'refused' });
    expect((await asAdmin('GET', '/api/approvals')).approvals).toEqual([]);

    const actions = app.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => [e.action, e.actorName]);
    expect(actions).toEqual(
      expect.arrayContaining([
        ['approval.request', 'agent'],
        ['approval.approve', 'admin'],
        ['jail.ban', 'admin'],
        ['approval.refuse', 'admin'],
      ]),
    );
  });

  it('lets a request expire', async () => {
    await start({}, true);
    await connect(await token({ scopes: ['write'] }));
    const asked = await call('unban', { hostId: 1, jail: 'sshd', target: '203.0.113.7' });
    app.db
      .update(approvals)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .run();
    expect(await call('approval_status', { approvalId: asked.approvalId })).toMatchObject({ status: 'expired' });
    const late = await app.inject({
      method: 'POST',
      url: `/api/approvals/${asked.approvalId}/approve`,
      headers: { ...ORIGIN, cookie },
    });
    expect(late.json().result.code).toBe('CONFLICT');
  });

  it('blocks through the manual list once approved, and tells which lists hold an address', async () => {
    const addToBlocklist = vi.fn(async () => {});
    await start({ addToBlocklist, blocklistsHolding: async (sets: string[]) => sets }, true);
    await connect(await token({ scopes: ['write'] }));
    expect((await call('block', { hostId: 1, target: '10.1.2.3' })).error).toContain('FORBIDDEN');
    const asked = await call('block', { hostId: 1, target: '203.0.113.9/24', reason: 'botnet' });
    expect(asked).toMatchObject({ status: 'pending' });
    expect(addToBlocklist).not.toHaveBeenCalled();

    const approve = await app.inject({
      method: 'POST',
      url: `/api/approvals/${asked.approvalId}/approve`,
      headers: { ...ORIGIN, cookie },
    });
    expect(approve.json().result.ok).toBe(true);
    expect(addToBlocklist).toHaveBeenCalledWith(expect.stringMatching(/^bvr-bl-/), ['203.0.113.0/24'], 'in');
    expect(await call('blocklist_check', { hostId: 1, ip: '203.0.113.50' })).toMatchObject({
      lists: [{ kind: 'manual' }],
      entries: [{ entry: '203.0.113.0/24', comment: 'agent (MCP)', addedBy: 'admin' }],
    });
  });

  it('refuses local, private and signed-in addresses, with an audit entry', async () => {
    const ban = vi.fn(async () => {});
    await start({ ban }, true);
    // A user signed in from a public address
    const userId = app.db.select().from(sessions).get()?.userId ?? 0;
    app.db
      .insert(sessions)
      .values({ id: 'other', userId, expiresAt: new Date(Date.now() + 60_000), ip: '198.51.100.9', userAgent: '' })
      .run();
    await connect(await token({ scopes: ['write'] }));
    for (const target of ['127.0.0.1', '10.1.2.3', '172.0.0.0/8', '::ffff:192.168.1.1', 'fe80::1', '198.51.100.0/24']) {
      expect((await call('ban', { hostId: 1, jail: 'sshd', target })).error, target).toContain('FORBIDDEN');
    }
    expect(ban).not.toHaveBeenCalled();
    expect(app.db.select().from(auditLog).all().at(-1)).toMatchObject({ action: 'jail.ban', ok: false });
  });

  it('keeps a limited token to its instances', async () => {
    await start({ activeBans: async () => [] });
    await connect(await token({ scopes: ['read'], hostIds: [1] }));
    expect((await call('active_bans', { hostId: 2 })).error).toContain('FORBIDDEN');
  });

  it('reads the history and threats', async () => {
    await start();
    const now = Math.floor(Date.now() / 1000);
    const row = { hostId: 1, jail: 'sshd', ip: '203.0.113.1', bantime: 600, failures: 3 };
    app.db
      .insert(banEvents)
      .values([
        { ...row, bannedAt: now - 60 },
        { ...row, bannedAt: now - 120 },
        { ...row, ip: '203.0.113.2', bannedAt: now - 60 },
      ])
      .run();
    await connect(await token({ scopes: ['read'] }));
    const { bans } = await call('ban_history', { hostId: 1, ip: '203.0.113.1' });
    expect(bans).toHaveLength(2);
    const { threats } = await call('active_threats', { hostId: 1 });
    expect(threats).toMatchObject([{ ip: '203.0.113.1', bans: 2, jails: ['sshd'] }]);
    const resource = await (client as Client).readResource({ uri: 'banviewr://threats' });
    expect((resource.contents[0] as { text: string }).text).toContain('203.0.113.1');
  });

  it('covers every instance when none is given, never more than the token may see', async () => {
    await start({ activeBans: async () => [], listJails: async () => [], jailConfigs: async () => [] });
    const other = app.db
      .insert(hosts)
      .values({ name: 'Other', socketPath: '/o', dbPath: '/o', confPath: '/o' })
      .returning()
      .get();
    const bannedAt = Math.floor(Date.now() / 1000) - 60;
    const row = { jail: 'sshd', bantime: 600, failures: 3, bannedAt, domain: 'shop.example.com' };
    app.db
      .insert(banEvents)
      .values([
        { ...row, hostId: 1, ip: '203.0.113.1' },
        { ...row, hostId: other.id, ip: '203.0.113.2' },
      ])
      .run();
    await connect(await token({ scopes: ['read'] }));
    expect((await call('ban_history', {})).bans).toHaveLength(2);
    const { stats } = await call('ban_stats', {});
    expect(stats).toMatchObject({ totalBans: 2, slots: [] });
    expect((await call('ban_stats', { slots: true })).stats.slots).toHaveLength(2);
    await client?.close();

    await connect(await token({ scopes: ['read'], hostIds: [1] }));
    expect((await call('ban_history', {})).bans).toMatchObject([{ ip: '203.0.113.1' }]);
    expect((await call('ban_stats', {})).stats.totalBans).toBe(1);
    expect((await call('attacked_sites', {})).stats.domains).toMatchObject([{ bans: 1 }]);
    expect((await call('overview', {})).summary.hosts).toMatchObject([{ hostId: 1 }]);
    expect((await call('alerts', {})).reserved).toBe(0);
    for (const name of ['ban_history', 'ban_stats', 'attacked_sites', 'active_threats', 'alerts']) {
      expect((await call(name, { hostId: other.id })).error).toContain('FORBIDDEN');
    }
    const denied = app.db.select().from(auditLog).where(eq(auditLog.action, 'token.denied')).all();
    expect(denied.map((d) => d.target)).toContain('MCP ban_history');
  });

  it('limits the tools that start processes on the machines, token by token', async () => {
    const firewall = vi.fn(async () => ({ iptables: null, ipsets: null, nftables: null }) as never);
    await start({ firewall, listJails: async () => [] });
    await connect(await token({ scopes: ['read'] }));
    for (let i = 0; i < 10; i++) await call('firewall_audit', { hostId: 1 });
    expect((await call('firewall_audit', { hostId: 1 })).error).toContain('RATE_LIMITED');
    expect(firewall).toHaveBeenCalledTimes(10);
    await client?.close();
    await connect(await token({ scopes: ['read'] }));
    expect((await call('firewall_audit', { hostId: 1 })).error ?? '').not.toContain('RATE_LIMITED');
  });

  it('hides internal errors', async () => {
    await start({
      activeBans: async () => {
        throw new Error('secret path /etc/x');
      },
    });
    await connect(await token({ scopes: ['read'] }));
    expect(await call('active_bans', { hostId: 1 })).toEqual({ error: 'INTERNAL: Internal server error' });
  });

  it('refuses a session cookie and a missing token', async () => {
    await start();
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const withCookie = await app.inject({
      method: 'POST',
      url: '/api/mcp',
      headers: { ...ORIGIN, cookie },
      payload: body,
    });
    expect(withCookie.json().result.code).toBe('FORBIDDEN');
    const anonymous = await app.inject({ method: 'POST', url: '/api/mcp', headers: ORIGIN, payload: body });
    expect(anonymous.json().result.code).toBe('UNAUTHORIZED');
  });

  it('keeps a token made for an AI out of the REST API', async () => {
    const ban = vi.fn(async () => {});
    await start({ ban, activeBans: async () => [] }, true);
    const secret = await token({ scopes: ['write'], mcpOnly: true });
    await connect(secret);
    expect(await call('active_bans', { hostId: 1 })).toEqual({ bans: [] });
    const headers = { authorization: `Bearer ${secret}` };
    const direct = await app.inject({
      method: 'POST',
      url: '/api/hosts/1/jails/sshd/ban',
      headers,
      payload: { target: '203.0.113.7' },
    });
    expect(direct.json().result.code).toBe('FORBIDDEN');
    expect((await app.inject({ method: 'GET', url: '/api/hosts', headers })).json().result.code).toBe('FORBIDDEN');
    expect(ban).not.toHaveBeenCalled();
  });

  it('refuses a batch: many tools for one request of the rate limit', async () => {
    const firewall = vi.fn();
    await start({ firewall });
    const secret = await token({ scopes: ['read'] });
    const message = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'firewall_audit', arguments: { hostId: 1 } },
    };
    const res = await app.inject({
      method: 'POST',
      url: '/api/mcp',
      headers: { authorization: `Bearer ${secret}`, accept: 'application/json, text/event-stream' },
      payload: [message, { ...message, id: 2 }],
    });
    expect(res.statusCode).toBe(400);
    expect(firewall).not.toHaveBeenCalled();
  });

  it('caps the changes of one token waiting for a person', async () => {
    await start({}, true);
    await connect(await token({ scopes: ['write'] }));
    const ask = (i: number) => call('unban', { hostId: 1, jail: 'sshd', target: `203.0.113.${i}` });
    for (let i = 0; i < PENDING_MAX; i++) expect(await ask(i)).toMatchObject({ status: 'pending' });
    expect((await ask(100)).error).toContain('RATE_LIMITED');
    expect(app.db.select().from(approvals).all()).toHaveLength(PENDING_MAX);
  });

  it('never acts on this machine for a remote instance outside the server (stdio)', async () => {
    const remote = serverOnlyConnector();
    expect(await remote.status()).toMatchObject({ reachable: false, error: 'AGENT_OFFLINE' });
    expect(() => remote.addToBlocklist('bvr-bl-1', ['203.0.113.7'], 'in')).toThrow('HTTP MCP endpoint');
    expect(() => remote.firewall()).toThrow('HTTP MCP endpoint');
  });

  it('answers 405 on GET', async () => {
    await start();
    const secret = await token({ scopes: ['read'] });
    const res = await app.inject({ method: 'GET', url: '/api/mcp', headers: { authorization: `Bearer ${secret}` } });
    expect(res.statusCode).toBe(405);
  });
});
