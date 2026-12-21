import { X509Certificate } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import pkg from '../../package.json' with { type: 'json' };
import type { JailStatus } from '../../shared/fail2ban.ts';
import { agentBlocklists } from '../agentBlocklists.ts';
import { fetchPinnedCert, isRefusal, pinnedTls, postPinned } from '../agentPin.ts';
import { type AgentWriteLog, answerCall } from '../agentRpc.ts';
import { makeCertificate, startAgentTlsServer } from '../agentTls.ts';
import { updateAgent } from '../agentUpdates.ts';
import { AppError } from '../appError.ts';
import { resumeAgentBlocklists } from '../blocklists.ts';
import type { Fail2banConnector } from '../connectors/connector.ts';
import { agents, auditLog, hosts } from '../db/schema.ts';
import { buildTestApp, fakeConnector, pw, TEST_ORIGIN } from '../test-utils.ts';

const ADMIN = { username: 'admin', password: pw('agents-admin') };
const SSHD: JailStatus = {
  name: 'sshd',
  currentlyFailed: 1,
  totalFailed: 9,
  currentlyBanned: 1,
  totalBanned: 4,
  bannedIps: ['203.0.113.7'],
  fileList: '/var/log/auth.log',
};

let app: FastifyInstance;
let cookie: string;
let base: string;
const sockets: WebSocket[] = [];

async function start(opts: FastifyServerOptions = {}) {
  app = await buildTestApp({}, opts);
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', headers: TEST_ORIGIN, payload: ADMIN });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  base = `ws://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
}
beforeEach(() => start());
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await app.close();
});

const asAdmin = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...TEST_ORIGIN, cookie }, payload }).then((r) => r.json().result);

const enroll = (code: string) =>
  app
    .inject({ method: 'POST', url: '/api/agents/enroll', headers: { authorization: `Bearer ${code}` } })
    .then((r) => r.json().result);

async function addAgent(name = 'myoueb') {
  const created = await asAdmin('POST', '/api/agents', { name });
  const { secret } = await enroll(created.code);
  return { hostId: created.host.id as number, secret: secret as string, code: created.code as string };
}

// An agent process in miniature: says hello, answers calls with the given connector
function runAgent(
  secret: string,
  connector: Fail2banConnector,
  write = false,
  onWrite?: (e: AgentWriteLog) => void,
  {
    version = '9.9.9',
    config = false,
    configWrite = undefined as boolean | undefined,
    blocklists = false,
    ownSets = async () => [] as string[],
    runtime = undefined as 'container' | 'binary' | undefined,
    // Given: AGENT_AUTO_UPDATE=true on this agent, which serves selfUpdate with it
    selfUpdate = null as ((version: string) => Promise<{ from: string; to: string }>) | null,
  } = {},
) {
  const ws = new WebSocket(`${base}/api/agents/connect`, { headers: { authorization: `Bearer ${secret}` } });
  sockets.push(ws);
  const lists = blocklists ? agentBlocklists(connector, '127.0.0.1', ownSets) : null;
  ws.on('open', () =>
    ws.send(
      JSON.stringify({
        type: 'hello',
        version,
        write,
        config,
        configWrite: configWrite ?? config,
        blocklists,
        runtime,
        autoUpdate: selfUpdate !== null,
      }),
    ),
  );
  ws.on('message', async (data) => {
    const reply = await answerCall(connector, data, {
      write,
      config,
      configWrite: configWrite ?? config,
      blocklists: lists,
      selfUpdate,
      onWrite,
    });
    if (reply) ws.send(JSON.stringify(reply));
  });
  return ws;
}

const waitOnline = (hostId: number) => vi.waitFor(() => expect(app.agents.online(hostId)).not.toBeNull());

describe('agent enrolment', () => {
  it('creates an agent instance with a one-time code, traded for a secret', async () => {
    const created = await asAdmin('POST', '/api/agents', { name: 'myoueb' });
    expect(created.code).toMatch(/^bvre_/);
    expect(created.host).toMatchObject({ mode: 'agent', socketPath: '', status: { error: 'AGENT_OFFLINE' } });
    expect(created.host.agent).toMatchObject({ enrolled: false, online: false });

    const first = await enroll(created.code);
    expect(first.secret).toMatch(/^bvra_/);
    // One use only
    expect(await enroll(created.code)).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });

    // Only hashes are stored
    const row = app.db.select().from(agents).get();
    expect(JSON.stringify(row)).not.toContain(first.secret);
    expect(row?.enrollHash).toBeNull();
    const actions = app.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => `${e.action}:${e.ok}`);
    expect(actions).toEqual(expect.arrayContaining(['agent.create:true', 'agent.enroll:true', 'agent.enroll:false']));
  });

  it('refuses an expired code and API tokens passed as codes', async () => {
    const created = await asAdmin('POST', '/api/agents', { name: 'myoueb' });
    app.db
      .update(agents)
      .set({ enrollExpiresAt: new Date(Date.now() - 1000) })
      .run();
    expect(await enroll(created.code)).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
    expect(await enroll('bvr_not-a-code')).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
  });

  it('takes a right code from an address that sends wrong ones', async () => {
    const created = await asAdmin('POST', '/api/agents', { name: 'myoueb' });
    const codes = [];
    for (let i = 0; i < 8; i++) codes.push((await enroll(`bvre_wrong-${i}`)).code);
    expect(codes).toEqual([...Array(5).fill('UNAUTHORIZED'), ...Array(3).fill('RATE_LIMITED')]);
    expect((await enroll(created.code)).secret).toMatch(/^bvra_/);
    // One use only
    expect((await enroll(created.code)).secret).toBeUndefined();
  });

  it('needs a signed-in admin', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/agents', headers: TEST_ORIGIN, payload: { name: 'x' } });
    expect(res.json().result).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
  });

  it('keeps agent paths out of reach', async () => {
    const { hostId } = await addAgent();
    const res = await asAdmin('PATCH', `/api/hosts/${hostId}`, { socketPath: '/run/other.sock' });
    expect(res).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(await asAdmin('PATCH', `/api/hosts/${hostId}`, { name: 'renamed' })).toMatchObject({ ok: true });
  });
});

describe('agent connection', () => {
  it('refuses an unknown secret before the upgrade', async () => {
    const ws = new WebSocket(`${base}/api/agents/connect`, { headers: { authorization: 'Bearer bvra_wrong' } });
    sockets.push(ws);
    const error = await new Promise<Error>((resolve) => ws.on('error', resolve));
    expect(error.message).toContain('401');
  });

  const connectStatus = (secret: string) =>
    app
      .inject({ url: '/api/agents/connect', headers: { authorization: `Bearer ${secret}` } })
      .then((res) => res.statusCode);

  it('connects a right secret from an address that floods wrong ones', async () => {
    const { hostId, secret } = await addAgent();
    const statuses = [];
    // Past the app-wide limit (300 a minute) too
    for (let i = 0; i < 320; i++) statuses.push(await connectStatus(`bvra_wrong-${i}`));
    expect(statuses.filter((s) => s === 401)).toHaveLength(20);
    expect(statuses.filter((s) => s === 429)).toHaveLength(300);
    runAgent(secret, fakeConnector());
    await waitOnline(hostId);
  });

  it('limits an agent that connects in a loop, not the other agents', async () => {
    const looping = await addAgent('looping');
    const other = await addAgent('other');
    for (let i = 0; i < 20; i++) expect(await connectStatus(looping.secret)).not.toBe(429);
    expect(await connectStatus(looping.secret)).toBe(429);
    runAgent(other.secret, fakeConnector());
    await waitOnline(other.hostId);
  });

  it('serves the remote fail2ban through the agent, read-only', async () => {
    const { hostId, secret } = await addAgent();
    const ban = vi.fn();
    runAgent(
      secret,
      fakeConnector({
        listJails: async () => [SSHD],
        jailConfigs: async () => [],
        ban,
        status: async () => ({ reachable: true, version: '1.1.0', error: null }),
      }),
    );
    await waitOnline(hostId);

    const { host } = await asAdmin('GET', `/api/hosts/${hostId}`);
    expect(host).toMatchObject({
      status: { reachable: true },
      // An agent that does not say how it runs (before 0.38.0): unknown, and 9.9.9 is not older
      agent: { online: true, version: '9.9.9', write: false, runtime: null, outdated: false },
    });
    const { jails } = await asAdmin('GET', `/api/hosts/${hostId}/jails`);
    expect(jails).toMatchObject([{ name: 'sshd', currentlyBanned: 1 }]);

    const refused = await asAdmin('POST', `/api/hosts/${hostId}/jails/sshd/ban`, { target: '198.51.100.1' });
    expect(refused).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(ban).not.toHaveBeenCalled();
    // Blocklists never go through an agent
    const list = await asAdmin('POST', `/api/hosts/${hostId}/blocklists`, { name: 'l', url: 'https://l.example/ip' });
    expect(list).toMatchObject({ ok: false });
  });

  it('bans, unbans and runs jail actions when the agent allows changes, both sides keeping a trace', async () => {
    const { hostId, secret } = await addAgent();
    const ban = vi.fn(async () => {});
    const unban = vi.fn(async () => {});
    const jailAction = vi.fn(async () => {});
    const traces: AgentWriteLog[] = [];
    runAgent(
      secret,
      fakeConnector({ listJails: async () => [SSHD], jailConfigs: async () => [], ban, unban, jailAction }),
      true,
      (entry) => traces.push(entry),
    );
    await waitOnline(hostId);
    expect((await asAdmin('GET', `/api/hosts/${hostId}`)).host.agent).toMatchObject({ write: true });

    const target = { target: '198.51.100.1' };
    const banned = await asAdmin('POST', `/api/hosts/${hostId}/jails/sshd/ban`, target);
    expect(banned).toMatchObject({ ok: true });
    expect(await asAdmin('POST', `/api/hosts/${hostId}/jails/sshd/unban`, target)).toMatchObject({ ok: true });
    expect(await asAdmin('POST', `/api/hosts/${hostId}/jails/sshd/reload`)).toMatchObject({ ok: true });
    expect(ban).toHaveBeenCalledWith('sshd', '198.51.100.1', 'user admin from 127.0.0.1');
    expect(unban).toHaveBeenCalledWith('sshd', '198.51.100.1', 'user admin from 127.0.0.1');
    expect(jailAction).toHaveBeenCalledWith('sshd', 'reload', 'user admin from 127.0.0.1');

    // The agent's log gets each change with who asked, the central's audit log too
    expect(traces.map((t) => [t.method, t.ok])).toEqual([
      ['ban', true],
      ['unban', true],
      ['jailAction', true],
    ]);
    const actions = app.db
      .select()
      .from(auditLog)
      .all()
      .filter((e) => e.hostId === hostId && e.action.startsWith('jail.'))
      .map((e) => [e.action, e.actorName, e.ok]);
    expect(actions).toEqual([
      ['jail.ban', 'admin', true],
      ['jail.unban', 'admin', true],
      ['jail.reload', 'admin', true],
    ]);
  });

  it("reaches jail settings and fail2ban's files only with AGENT_CONFIG, and AGENT_WRITE to change them", async () => {
    const settings = { bantime: 600, findtime: 600, maxretry: 5, ignoreip: ['127.0.0.1/8'] };
    const setJailSettings = vi.fn(async () => ({ persisted: true }));
    const writeConfigFile = vi.fn(async () => {});
    const connector = fakeConnector({
      listJails: async () => [SSHD],
      jailConfigs: async () => [],
      jail: async () => SSHD,
      jailSettings: async () => settings,
      configWritable: async () => true,
      setJailSettings,
      configFiles: async () => ({
        files: [{ dir: 'jail.d', name: 'mine.local', size: 9, editable: true }],
        writable: ['jail.d', 'filter.d'],
      }),
      readConfigFile: async () => '[sshd]\n',
      writeConfigFile,
    });
    const traces: AgentWriteLog[] = [];
    const settingsUrl = (hostId: number) => `/api/hosts/${hostId}/jails/sshd/settings`;
    const files = (hostId: number) => `/api/hosts/${hostId}/config/files`;

    // AGENT_WRITE without AGENT_CONFIG: settings read, never changed, files out of reach
    const plain = await addAgent('plain');
    runAgent(plain.secret, connector, true);
    await waitOnline(plain.hostId);
    expect((await asAdmin('GET', `/api/hosts/${plain.hostId}`)).host.agent).toMatchObject({
      write: true,
      config: false,
    });
    expect(await asAdmin('GET', settingsUrl(plain.hostId))).toMatchObject({ settings, persistable: false });
    expect(await asAdmin('PATCH', settingsUrl(plain.hostId), { maxretry: 3 })).toMatchObject({ code: 'FORBIDDEN' });
    expect(await asAdmin('GET', files(plain.hostId))).toMatchObject({
      code: 'FORBIDDEN',
      error: expect.stringContaining('AGENT_CONFIG'),
    });

    // An agent older than the protocol: told to update instead of waiting for an answer
    const old = await addAgent('old');
    runAgent(old.secret, connector, true, undefined, { version: '0.11.1', config: true, runtime: 'binary' });
    await waitOnline(old.hostId);
    expect((await asAdmin('GET', `/api/hosts/${old.hostId}`)).host.agent).toMatchObject({
      runtime: 'binary',
      outdated: true,
    });
    expect(await asAdmin('GET', settingsUrl(old.hostId))).toMatchObject({
      code: 'FORBIDDEN',
      error: expect.stringContaining('Update this agent'),
    });

    // AGENT_CONFIG without AGENT_WRITE: files read, nothing editable
    const reader = await addAgent('reader');
    runAgent(reader.secret, connector, false, undefined, { config: true });
    await waitOnline(reader.hostId);
    expect(await asAdmin('GET', files(reader.hostId))).toMatchObject({
      files: [{ name: 'mine.local', editable: false }],
      writable: [],
    });

    // AGENT_CONFIG=read with AGENT_WRITE: files shown, secrets masked by the agent, no change at all
    const readOnly = await addAgent('read');
    runAgent(readOnly.secret, connector, true, undefined, { config: true, configWrite: false });
    await waitOnline(readOnly.hostId);
    expect((await asAdmin('GET', `/api/hosts/${readOnly.hostId}`)).host.agent).toMatchObject({
      config: true,
      configWrite: false,
    });
    expect(await asAdmin('GET', files(readOnly.hostId))).toMatchObject({
      files: [{ name: 'mine.local', editable: false }],
      writable: [],
    });
    expect(await asAdmin('GET', settingsUrl(readOnly.hostId))).toMatchObject({ settings, persistable: false });
    expect(await asAdmin('PATCH', settingsUrl(readOnly.hostId), { maxretry: 3 })).toMatchObject({
      code: 'FORBIDDEN',
      error: expect.stringContaining('AGENT_CONFIG is read'),
    });
    expect(setJailSettings).not.toHaveBeenCalled();
    // The agent refuses on its own too, whatever a central asks
    const asked = JSON.stringify({
      type: 'call',
      id: 1,
      method: 'writeConfigFile',
      params: ['jail.d', 'x.local', '', 'a'],
    });
    expect(await answerCall(connector, asked, { write: true, config: true, configWrite: false })).toMatchObject({
      ok: false,
      error: 'AGENT_CONFIG is read-only on the agent',
    });
    expect(writeConfigFile).not.toHaveBeenCalled();

    // Both: the whole of it, the agent's log telling who asked, without a file's content
    const full = await addAgent('full');
    runAgent(full.secret, connector, true, (e) => traces.push(e), { config: true });
    await waitOnline(full.hostId);
    expect(await asAdmin('PATCH', settingsUrl(full.hostId), { maxretry: 3 })).toMatchObject({ persisted: true });
    expect(setJailSettings).toHaveBeenCalledWith('sshd', { maxretry: 3 }, 'user admin from 127.0.0.1');
    expect(await asAdmin('GET', `/api/hosts/${full.hostId}/config/file?dir=jail.d&name=mine.local`)).toMatchObject({
      content: '[sshd]\n',
    });
    const content = `[sshd]\n${'# note\n'.repeat(50)}maxretry = 3\n`;
    const saved = await asAdmin('PUT', `/api/hosts/${full.hostId}/config/file`, {
      dir: 'jail.d',
      name: 'mine.local',
      content,
    });
    expect(saved).toMatchObject({ ok: true });
    expect(writeConfigFile).toHaveBeenCalledWith('jail.d', 'mine.local', content, 'user admin from 127.0.0.1');
    expect(traces.map((t) => [t.method, t.ok, t.params[2]])).toEqual([
      ['setJailSettings', true, 'user admin from 127.0.0.1'],
      ['writeConfigFile', true, `<${content.length} chars>`],
    ]);
  });

  it('turns an invalid answer into an error', async () => {
    const { hostId, secret } = await addAgent();
    runAgent(secret, fakeConnector({ listJails: async () => [{ name: 42 }] as never, jailConfigs: async () => [] }));
    await waitOnline(hostId);
    expect(await asAdmin('GET', `/api/hosts/${hostId}/jails`)).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
  });

  it('refuses bans whose address is not an address', async () => {
    const { hostId, secret } = await addAgent();
    const ban = { ip: '<b>@everyone</b>', jail: 'sshd', bannedAt: new Date().toISOString(), bantime: 600, failures: 3 };
    runAgent(secret, fakeConnector({ activeBans: async () => [ban], recentBans: async () => [ban] }));
    await waitOnline(hostId);
    expect(await asAdmin('GET', `/api/hosts/${hostId}/bans`)).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
  });

  it('asks a recent agent for the chosen jails only, an older one for all its bans', async () => {
    const asked: unknown[] = [];
    const connector = fakeConnector({
      activeBans: async (...args) => {
        asked.push(args);
        return [];
      },
    });
    const recent = await addAgent('recent');
    runAgent(recent.secret, connector);
    const older = await addAgent('older');
    runAgent(older.secret, connector, false, undefined, { version: '0.64.2' });
    for (const { hostId } of [recent, older]) {
      await waitOnline(hostId);
      const host = app.db.select().from(hosts).where(eq(hosts.id, hostId)).get();
      if (host) await app.connect(host).activeBans(['sshd']);
    }
    expect(asked).toEqual([[['sshd']], []]);
  });

  it('cuts off the old connection when the agent enrols again', async () => {
    const { hostId, secret } = await addAgent();
    const ws = runAgent(secret, fakeConnector());
    await waitOnline(hostId);
    const closed = new Promise<number>((resolve) => ws.on('close', resolve));
    const { code } = await asAdmin('POST', `/api/agents/${hostId}/code`);
    await enroll(code);
    expect(await closed).toBe(4001);
    await vi.waitFor(() => expect(app.agents.online(hostId)).toBeNull());
  });

  it('loads blocklists on the agent only with AGENT_BLOCKLISTS, in its own sets, and again when it comes back', async () => {
    const addToBlocklist = vi.fn(async () => {});
    const loadBlocklist = vi.fn(async () => ({ ipv6Error: null }));
    const dropBlocklist = vi.fn(async () => {});
    const connector = fakeConnector({ addToBlocklist, loadBlocklist, dropBlocklist });
    const { hostId, secret } = await addAgent();
    const manual = `/api/hosts/${hostId}/blocklists/manual/entries`;

    // Changes allowed, lists not: refused before anything is sent, the page says why
    const first = runAgent(secret, connector, true);
    await waitOnline(hostId);
    const refused = await asAdmin('POST', manual, { text: '198.51.100.7' });
    expect(refused).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(refused.error).toContain('AGENT_BLOCKLISTS=true');
    expect((await asAdmin('GET', '/api/hosts')).hosts.find((h: { id: number }) => h.id === hostId).agent).toMatchObject(
      {
        write: true,
        blocklists: false,
      },
    );
    const gone = new Promise((resolve) => first.on('close', resolve));
    first.close();
    await gone;
    await vi.waitFor(() => expect(app.agents.online(hostId)).toBeNull());

    // With the switch: the entry lands in the agent's own set, bvr-ag-<id>
    runAgent(secret, connector, true, undefined, { blocklists: true, ownSets: async () => ['bvr-ag-99'] });
    await waitOnline(hostId);
    expect(await asAdmin('POST', manual, { text: '198.51.100.7 2001:db8::7' })).toMatchObject({ added: 2 });
    const { blocklist } = await asAdmin('GET', `/api/hosts/${hostId}/blocklists/manual`);
    expect(addToBlocklist).toHaveBeenCalledWith(`bvr-ag-${blocklist.id}`, ['198.51.100.7', '2001:db8::7'], 'in');

    // Back after a reboot: lists the central no longer has go, the others load again
    await resumeAgentBlocklists(app, hostId);
    expect(dropBlocklist).toHaveBeenCalledWith('bvr-ag-99');
    expect(loadBlocklist).toHaveBeenCalledWith(`bvr-ag-${blocklist.id}`, ['198.51.100.7', '2001:db8::7'], 'in');
    expect((await asAdmin('GET', `/api/hosts/${hostId}/blocklists/manual`)).blocklist).toMatchObject({
      entries: 2,
      entries6: 1,
      lastError: '',
      set: `bvr-ag-${blocklist.id}`,
    });
  });

  it('forgets the agent with its instance', async () => {
    const { hostId, secret } = await addAgent();
    const ws = runAgent(secret, fakeConnector());
    await waitOnline(hostId);
    const closed = new Promise<number>((resolve) => ws.on('close', resolve));
    expect(await asAdmin('DELETE', `/api/hosts/${hostId}`)).toMatchObject({ ok: true });
    expect(await closed).toBe(4001);
    expect(app.db.select().from(agents).all()).toEqual([]);
  });
  it('cuts an agent off but keeps its instance, its last mode and rights, until a new code', async () => {
    const { hostId, secret } = await addAgent();
    const ws = runAgent(secret, fakeConnector(), true, undefined, { config: true, runtime: 'binary' });
    await waitOnline(hostId);
    const closed = new Promise<number>((resolve) => ws.on('close', resolve));
    expect(await asAdmin('POST', `/api/agents/${hostId}/revoke`)).toMatchObject({ ok: true });
    // Refused: the agent removes its blocklists and stops using that secret
    expect(await closed).toBe(4001);
    const { host } = await asAdmin('GET', `/api/hosts/${hostId}`);
    expect(host.agent).toMatchObject({
      revoked: true,
      enrolled: false,
      online: false,
      runtime: 'binary',
      lastRights: { write: true, config: 'write', blocklists: false, logs: false },
    });
    const again = new WebSocket(`${base}/api/agents/connect`, { headers: { authorization: `Bearer ${secret}` } });
    // Refused before it opens: nothing to close afterwards
    again.on('error', () => {});
    expect(
      await new Promise((resolve) => again.on('unexpected-response', (_req, res) => resolve(res.statusCode))),
    ).toBe(401);

    const { code } = await asAdmin('POST', `/api/agents/${hostId}/code`);
    await enroll(code);
    expect((await asAdmin('GET', `/api/hosts/${hostId}`)).host.agent).toMatchObject({ revoked: false, enrolled: true });
    expect(
      app.db
        .select()
        .from(auditLog)
        .all()
        .map((e) => e.action),
    ).toContain('agent.revoke');
  });
});

describe('agent cut off between its connection and its hello', () => {
  const HELLO = JSON.stringify({ type: 'hello', version: '9.9.9', write: true, config: true });
  // Connected with a secret still valid, silent so far
  async function connectSilently(secret: string) {
    const ws = new WebSocket(`${base}/api/agents/connect`, { headers: { authorization: `Bearer ${secret}` } });
    sockets.push(ws);
    await new Promise((resolve) => ws.on('open', resolve));
    return { ws, closed: new Promise<number>((resolve) => ws.on('close', resolve)) };
  }

  it('refuses the hello of an agent revoked meanwhile', async () => {
    const { hostId, secret } = await addAgent();
    const { ws, closed } = await connectSilently(secret);
    expect(await asAdmin('POST', `/api/agents/${hostId}/revoke`)).toMatchObject({ ok: true });
    ws.send(HELLO);
    expect(await closed).toBe(4001);
    expect(app.agents.online(hostId)).toBeNull();
  });

  it('refuses the hello of an old secret once a new one was given, and keeps the new agent', async () => {
    const { hostId, secret } = await addAgent();
    const { ws, closed } = await connectSilently(secret);
    const { code } = await asAdmin('POST', `/api/agents/${hostId}/code`);
    runAgent((await enroll(code)).secret, fakeConnector(), false, undefined, { version: '9.9.8' });
    await waitOnline(hostId);
    ws.send(HELLO);
    expect(await closed).toBe(4001);
    expect(app.agents.online(hostId)?.version).toBe('9.9.8');
  });
});

describe('agent side: refused by the central', () => {
  it('knows a refused secret from a network error whose address holds 401', async () => {
    const ws = new WebSocket(`${base}/api/agents/connect`, { headers: { authorization: 'Bearer bvra_wrong' } });
    const err = await new Promise<Error>((resolve) => ws.on('error', resolve));
    expect(isRefusal(err)).toBe(true);
    expect(isRefusal(new Error('connect ECONNREFUSED 192.0.2.7:4010'))).toBe(false);
    expect(isRefusal(new Error('Unexpected server response: 502'))).toBe(false);
  });
});

describe('agent updates', () => {
  const asked: string[] = [];
  const update = async (version: string) => {
    asked.push(version);
    return { from: '0.41.0', to: version };
  };
  beforeEach(() => {
    asked.length = 0;
  });

  it('updates an agent behind this server only with the switch here and AGENT_AUTO_UPDATE there', async () => {
    const { hostId, secret } = await addAgent();
    const first = runAgent(secret, fakeConnector(), false, undefined, {
      version: '0.1.0',
      runtime: 'binary',
      selfUpdate: update,
    });
    await waitOnline(hostId);
    // Installed with --auto-update: the switch here turned on with it
    const autoUpdateOf = async (id: number) => (await asAdmin('GET', `/api/hosts/${id}`)).host.agent.autoUpdate;
    expect(await autoUpdateOf(hostId)).toMatchObject({ enabled: true, allowed: true });
    // Turned off by the admin: nothing on its own, even when the agent comes back
    expect(await asAdmin('PUT', `/api/agents/${hostId}/auto-update`, { enabled: false })).toMatchObject({ ok: true });
    first.close();
    await vi.waitFor(() => expect(app.agents.online(hostId)).toBeNull());
    runAgent(secret, fakeConnector(), false, undefined, { version: '0.1.0', runtime: 'binary', selfUpdate: update });
    await waitOnline(hostId);
    expect(await autoUpdateOf(hostId)).toMatchObject({ enabled: false, allowed: true });
    expect(await updateAgent(app, hostId, false, '0.42.0')).toBeNull();
    expect(asked).toEqual([]);

    expect(await asAdmin('PUT', `/api/agents/${hostId}/auto-update`, { enabled: true })).toMatchObject({ ok: true });
    // Turned on: at once to this server's version
    await vi.waitFor(() => expect(asked).toEqual([pkg.version]));
    asked.length = 0;
    expect(await updateAgent(app, hostId, false, '0.42.0')).toEqual({ from: '0.41.0', to: '0.42.0' });
    expect(asked).toEqual(['0.42.0']);
    // Already there or newer: nothing
    expect(await updateAgent(app, hostId, false, '0.1.0')).toBeNull();
    expect(await updateAgent(app, hostId, false, '0.0.9')).toBeNull();

    const { host } = await asAdmin('GET', `/api/hosts/${hostId}`);
    expect(host.agent.autoUpdate).toMatchObject({ enabled: true, allowed: true, updatedTo: '0.42.0', error: null });
    expect(host.agent.autoUpdate.checkedAt).not.toBeNull();
    const actions = app.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => `${e.action}:${e.detail}`);
    expect(actions).toContain('agent.autoUpdate:on');
  });

  it('keeps the failure, waits before trying again, and refuses where the machine did not allow it', async () => {
    const { hostId, secret } = await addAgent();
    const failing = async () => {
      asked.push('try');
      throw new AppError('UNAVAILABLE', 'Checksum mismatch for banviewr-agent-linux-amd64 0.42.0');
    };
    runAgent(secret, fakeConnector(), false, undefined, { version: '0.41.0', runtime: 'binary', selfUpdate: failing });
    await waitOnline(hostId);
    app.db.update(agents).set({ autoUpdate: true }).run();
    expect(await updateAgent(app, hostId, false, '0.42.0')).toBeNull();
    expect(await updateAgent(app, hostId, false, '0.42.0')).toBeNull();
    expect(asked).toEqual(['try']);
    const { host } = await asAdmin('GET', `/api/hosts/${hostId}`);
    expect(host.agent.autoUpdate.error).toContain('Checksum mismatch');

    const other = await addAgent('tower');
    runAgent(other.secret, fakeConnector(), false, undefined, { version: '0.41.0', runtime: 'binary' });
    await waitOnline(other.hostId);
    expect(await asAdmin('POST', `/api/agents/${other.hostId}/update`)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await expect(updateAgent(app, other.hostId, true, '0.42.0')).rejects.toThrow('AGENT_AUTO_UPDATE is off');
  });
});

describe('agent side', () => {
  it('answers checked calls, changes only with AGENT_WRITE', async () => {
    const ban = vi.fn(async () => {});
    const connector = fakeConnector({ ban, jail: async () => SSHD });
    const traces: AgentWriteLog[] = [];
    const call = (method: string, params: unknown[], write = false) =>
      answerCall(connector, JSON.stringify({ type: 'call', id: 1, method, params }), {
        write,
        onWrite: (entry) => traces.push(entry),
      });
    // Read-only: refused before fail2ban is asked, and written in the log
    expect(await call('ban', ['sshd', '1.2.3.4', 'user admin'])).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(ban).not.toHaveBeenCalled();
    expect(traces).toMatchObject([{ method: 'ban', ok: false }]);
    // Checked again here, whatever the central let through: no network wide enough to cut the machine off
    expect(await call('ban', ['sshd', '10.0.0.0/4', 'user admin'], true)).toMatchObject({ code: 'VALIDATION' });
    expect(await call('jailAction', ['sshd', 'restart', 'user admin'], true)).toMatchObject({ code: 'VALIDATION' });
    expect(await call('loadBlocklist', ['set', []], true)).toBeNull();
    expect(await call('ban', ['sshd', '1.2.3.4', 'user admin'], true)).toMatchObject({ ok: true });
    expect(ban).toHaveBeenCalledWith('sshd', '1.2.3.4', 'user admin');
    expect(await call('jail', [42])).toMatchObject({ ok: false, code: 'VALIDATION' });
    // Never an option of fail2ban-client
    expect(await call('jail', ['--help'])).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await call('jail', ['sshd'])).toMatchObject({ ok: true, value: SSHD });
    expect(await answerCall(connector, 'not json', { write: true })).toBeNull();
  });

  it("keeps fail2ban's files and settings from the central without AGENT_CONFIG", async () => {
    const writeConfigFile = vi.fn(async () => {});
    const connector = fakeConnector({ writeConfigFile, readConfigFile: async () => 'x' });
    const call = (method: string, params: unknown[], config: boolean) =>
      answerCall(connector, JSON.stringify({ type: 'call', id: 1, method, params }), { write: true, config });
    const write = ['jail.d', 'mine.local', '[sshd]\n', 'user admin'];
    expect(await call('writeConfigFile', write, false)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await call('readConfigFile', ['', 'jail.local'], false)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(writeConfigFile).not.toHaveBeenCalled();
    // Checked here too: no action.d, no path
    expect(await call('writeConfigFile', ['action.d', 'x.local', '', 'a'], true)).toMatchObject({ code: 'VALIDATION' });
    expect(await call('readConfigFile', ['jail.d', '../../shadow'], true)).toMatchObject({ code: 'VALIDATION' });
    expect(await call('writeConfigFile', write, true)).toMatchObject({ ok: true });
  });
});

describe('agent HTTPS port (AGENT_TLS_PORT)', () => {
  it('enrols and connects an agent that pins the certificate, and serves nothing else', async () => {
    // Loopback trusted, as by default: the main port would believe these headers
    await app.close();
    await start({ trustProxy: 'loopback' });
    expect((await asAdmin('GET', '/api/agents/tls')).tls).toBeNull();
    const made = makeCertificate();
    const fingerprint = new X509Certificate(made.cert).fingerprint256;
    const server = await startAgentTlsServer(app, { ...made, fingerprint }, 0, '127.0.0.1');
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const url = `https://127.0.0.1:${port}`;
    const pem = await fetchPinnedCert(new URL(url), fingerprint, 2000);
    const tls = pinnedTls(pem, fingerprint);

    const created = await asAdmin('POST', '/api/agents', { name: 'echosystem' });
    const enrolled = await postPinned(
      `${url}/api/agents/enroll`,
      { authorization: `Bearer ${created.code}` },
      tls,
      2000,
    );
    const { secret } = (enrolled.body as { result: { secret: string } }).result;
    expect(secret).toMatch(/^bvra_/);

    const ws = new WebSocket(`wss://127.0.0.1:${port}/api/agents/connect`, {
      headers: { authorization: `Bearer ${secret}` },
      ...tls,
    });
    sockets.push(ws);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: '9.9.9', write: false, config: false })));
    await waitOnline(created.host.id);

    // Nothing stands in front of this port: the address is the connection's, whatever the headers say
    const forged = {
      authorization: 'Bearer bvre_wrong',
      'x-forwarded-for': '203.0.113.50',
      forwarded: 'for=203.0.113.50',
    };
    await postPinned(`${url}/api/agents/enroll`, forged, tls, 2000);
    const refused = app.db.select().from(auditLog).where(eq(auditLog.action, 'agent.enroll')).all();
    expect(refused.at(-1)).toMatchObject({ ok: false, ip: '127.0.0.1' });

    // The UI, the API and the login page stay on the main port
    const other = await postPinned(`${url}/api/auth/login`, {}, tls, 2000).catch((err: Error) => err);
    expect(String(other)).toMatch(/HTTP 404/);
  });
});
