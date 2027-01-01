// Dev only: a whole BanviewR test server with made-up machines, to try every page and button without a
// fail2ban nor the production.
//
//   npm run dev:demo      # then http://localhost:5185, in place of npm run dev
//
// The server, the routes, the background tasks and the agents' link are the real ones; only fail2ban,
// the firewalls (fakeFail2ban.ts), Cloudflare and example.com (demoCloudflare.ts) are played. One machine
// per kind of agent: full rights, read-only in Docker, outdated, with a broken firewall, offline, never
// enrolled. What is changed from the pages works, and is gone at the next start, notes aside.
// Private files, never committed: DEMO_MACHINES=<file.json>, machines in place of MACHINES below;
// DEMO_HISTORY=<file.json>, a copy of a real ban history; DEMO_NOTES=<file.json>, keeps notes and tags.
// Sign in with TEST_LOGIN_USER and TEST_LOGIN_PASSWORD from .env.

import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import WebSocket from 'ws';
import pkg from '../package.json' with { type: 'json' };
import { agentBlocklists } from '../server/agentBlocklists.ts';
import { answerCall, replyText } from '../server/agentRpc.ts';
import { startBanSync, syncBans } from '../server/banEvents.ts';
import { startBlocklistRefresh } from '../server/blocklists.ts';
import { startCloudflareSync } from '../server/cloudflareSync.ts';
import { approvals, hosts } from '../server/db/schema.ts';
import { checkAll, startFirewallWatch } from '../server/firewallWatch.ts';
import { openGeoIp } from '../server/geoip.ts';
import { startTimedUnbans } from '../server/jailSettings.ts';
import { checkAllJails, startJailWatch } from '../server/jailWatch.ts';
import { startManualExpiry } from '../server/manualBlocklist.ts';
import { checkProblems, startProblemWatch } from '../server/problemWatch.ts';
import { buildTestApp } from '../server/test-utils.ts';
import { SAFE_RANGES } from '../shared/safeRanges.ts';
import { playCloudflare } from './demoCloudflare.ts';
import { keepNotes, readHistory } from './demoHistory.ts';
import { type Firewall, fakeFail2ban, madeUpBans } from './fakeFail2ban.ts';

// ip: where its agent connects from, null for the machine BanviewR runs on
type Machine = {
  name: string;
  ip: string | null;
  jails: string[];
  ignoreip: string[];
  firewall?: Firewall;
  fault?: boolean;
  // What its agent allows, full rights when left out
  agent?: Partial<typeof FULL>;
  state?: 'offline' | 'waiting';
};
const FULL = {
  version: pkg.version as string,
  write: true,
  config: true,
  configWrite: true,
  blocklists: true,
  logs: true,
  runtime: 'binary' as 'binary' | 'container',
  autoUpdate: true,
};

const MACHINES: Machine[] = [
  { name: 'Central', ip: null, jails: ['sshd'], ignoreip: [] },
  {
    name: 'Web server',
    ip: '192.168.1.20',
    jails: ['sshd', 'nginx-auth', 'nginx-4xx', 'recidive'],
    ignoreip: ['127.0.0.0/8', '192.168.0.0/16', '203.0.113.7', '198.51.100.0/24', '104.16.0.0/13', '172.64.0.0/13'],
  },
  { name: 'Remote server', ip: '9.9.9.9', jails: ['sshd', 'postfix'], ignoreip: ['127.0.0.0/8', '203.0.113.7'] },
];
const LAN = ['127.0.0.0/8', '192.168.0.0/16'];
// One per situation an agent can be in, added to the machines above
const SITUATIONS: Machine[] = [
  {
    name: 'Test read-only Docker',
    ip: '192.168.1.31',
    jails: ['sshd', 'nginx-auth'],
    ignoreip: LAN,
    agent: {
      write: false,
      configWrite: false,
      blocklists: false,
      logs: false,
      runtime: 'container',
      autoUpdate: false,
    },
  },
  {
    name: 'Test old agent',
    ip: '192.168.1.32',
    jails: ['sshd', 'postfix'],
    ignoreip: LAN,
    agent: { version: '0.45.0' },
  },
  {
    name: 'Test broken firewall',
    ip: '192.168.1.33',
    jails: ['sshd', 'apache-auth', 'nginx-4xx', 'my-app'],
    ignoreip: [],
    firewall: 'ipset',
    fault: true,
  },
  { name: 'Test offline', ip: '192.168.1.34', jails: ['sshd'], ignoreip: LAN, state: 'offline' },
  { name: 'Test not enrolled', ip: null, jails: [], ignoreip: [], state: 'waiting' },
];
const FIREWALLS: Firewall[] = ['iptables', 'ipset', 'nftables'];

if (existsSync('.env')) process.loadEnvFile('.env');
const { TEST_LOGIN_USER: username, TEST_LOGIN_PASSWORD: password } = process.env;
const { DEMO_MACHINES, DEMO_HISTORY, DEMO_NOTES, PORT = '3025' } = process.env;
if (!username || !password) throw new Error('TEST_LOGIN_USER and TEST_LOGIN_PASSWORD are needed in .env');
const main: Machine[] = DEMO_MACHINES ? JSON.parse(readFileSync(DEMO_MACHINES, 'utf8')) : MACHINES;
const history = readHistory(DEMO_HISTORY);
playCloudflare();

// Cloudflare's, banned by mistake where the firewall is broken: the dashboard must say so
const CLOUDFLARE_IP = SAFE_RANGES.cloudflare.ranges[0]?.split('/')[0] ?? '';

function play(machine: Machine, index: number) {
  const kept = history.get(machine.name);
  const past = kept ?? madeUpBans(machine.jails, 1000 + index * 77);
  if (machine.fault) {
    const at = Math.floor(Date.now() / 1000) - 900;
    past.push({ jail: 'nginx-4xx', ip: CLOUDFLARE_IP, timeofban: at, bantime: 86_400, failures: 5 });
  }
  const jails = [...new Set([...machine.jails, ...past.map((b) => b.jail)])];
  const firewall = machine.firewall ?? FIREWALLS[index % FIREWALLS.length] ?? 'iptables';
  return fakeFail2ban({ jails, ignoreip: machine.ignoreip, past, firewall, fault: machine.fault });
}

const [local, ...remote] = main;
if (!local) throw new Error('No machine');
const localFail2ban = play(local, 0);
const app = await buildTestApp(
  { connect: () => localFail2ban.connector, geo: openGeoIp('data/geoip'), secretKey: randomBytes(32) },
  // The agents below and Vite say who the client is
  { trustProxy: '127.0.0.1', logger: { level: 'warn' } },
);
app.db.update(hosts).set({ name: local.name }).where(eq(hosts.id, 1)).run();

// The server's own background tasks, those reaching the outside left out (GeoIP, versions)
startBanSync(app, 365);
startBlocklistRefresh(app);
startManualExpiry(app);
startTimedUnbans(app);
startFirewallWatch(app);
startJailWatch(app);
startProblemWatch(app);
startCloudflareSync(app);

const origin = { host: 'demo', origin: 'http://demo' };
const setup = await app.inject({
  method: 'POST',
  url: '/api/auth/setup',
  headers: origin,
  payload: { username, password },
});
const cookie = setup.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
if (!cookie) throw new Error(`Setup refused: ${setup.body}`);

// As the signed-in admin. A refusal is printed, not fatal: the other pages still have their data
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
async function call(method: Method, path: string, payload?: object) {
  const res = await app.inject({ method, url: `/api${path}`, headers: { ...origin, cookie }, payload });
  const result = res.json().result ?? {};
  if (result.ok === false) console.error(`${method} ${path}: ${result.code} ${result.error}`);
  return result;
}

await app.listen({ port: Number(PORT), host: '127.0.0.1' });

async function startAgent(machine: Machine, secret: string, index: number) {
  const fake = play(machine, index);
  const rights = { ...FULL, ...machine.agent };
  const connect = async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/api/agents/connect`, {
      headers: { authorization: `Bearer ${secret}`, ...(machine.ip ? { 'x-forwarded-for': machine.ip } : {}) },
    });
    const lists = rights.blocklists ? agentBlocklists(fake.connector, 'demo.invalid', async () => fake.sets()) : null;
    // An update comes back a moment later under its new version, as the real agent restarts on it
    const selfUpdate = async (to: string) => {
      const from = rights.version;
      rights.version = to;
      setTimeout(() => socket.close(), 500);
      setTimeout(() => void connect(), 2500);
      return { from, to };
    };
    const serve = { ...rights, blocklists: lists, selfUpdate: rights.autoUpdate ? selfUpdate : null };
    socket.on('open', () => socket.send(JSON.stringify({ type: 'hello', ...rights })));
    socket.on('message', async (data) => {
      const reply = await answerCall(fake.connector, data.toString(), serve);
      if (reply) socket.send(replyText(reply));
    });
    socket.on('error', (err) => console.error(`${machine.name}:`, err.message));
    await once(socket, 'open');
    return socket;
  };
  const socket = await connect();
  if (machine.state === 'offline') setTimeout(() => socket.close(), 4000);
}

for (const [i, machine] of [...remote, ...SITUATIONS].entries()) {
  const { code } = await call('POST', '/agents', { name: machine.name });
  if (machine.state === 'waiting') continue;
  const enrolled = await app.inject({
    method: 'POST',
    url: '/api/agents/enroll',
    headers: { authorization: `Bearer ${code}` },
  });
  await startAgent(machine, enrolled.json().result.secret, i + 1);
}

const rows = app.db.select().from(hosts).all();
const idOf = (name: string | undefined) => rows.find((h) => h.name === name)?.id ?? 1;
// Their first round came before the agents: the history and the checks are read now
for (const row of rows) {
  if (app.agents.online(row.id) || row.id === 1) await syncBans(app.db, app.connect(row), row.id);
}
await Promise.all([checkAll(app), checkAllJails(app), checkProblems(app)]);

const broken = idOf('Test broken firewall');
const first = idOf(remote[0]?.name ?? local.name);

if (!(DEMO_NOTES && keepNotes(app.db, DEMO_NOTES))) {
  const home = await call('POST', '/ip-tags', { name: 'Home', color: 'cat-4' });
  const supplier = await call('POST', '/ip-tags', { name: 'Supplier', color: 'cat-5' });
  await call('PUT', '/ip-notes', { entry: '203.0.113.7', comment: 'Fibre box', tagIds: [home.tag?.id] });
  await call('PUT', '/ip-notes', { entry: CLOUDFLARE_IP, comment: 'Banned by mistake', tagIds: [supplier.tag?.id] });
}

for (const id of new Set([1, first, broken])) {
  const { blocklist } = await call('POST', `/hosts/${id}/blocklists`, {
    name: 'Example list',
    url: 'https://lists.example.com/drop.txt',
  });
  if (blocklist) await call('PATCH', `/hosts/${id}/blocklists/${blocklist.id}`, { enabled: true });
  await call('POST', `/hosts/${id}/blocklists/manual/entries`, {
    text: '203.0.113.99\n198.51.100.0/24',
    comment: 'Scans every night',
    expiresInDays: 30,
  });
}

// A second list, left off, on the first machine
await call('POST', `/hosts/${first}/blocklists`, { name: 'List left off', url: 'https://lists.example.com/drop.txt' });

// Library: a jail file and a filter shared by two machines, one group
const { group } = await call('POST', '/config/groups', { name: 'Web servers', hostIds: [first, broken] });
for (const [dir, name] of [
  ['jail.d', 'vsftpd.local'],
  ['filter.d', 'my-filter.local'],
] as const) {
  if (dir === 'filter.d') {
    const content = '[Definition]\nfailregex = ^.*login failed from <HOST>$\nignoreregex =\n';
    await call('PUT', `/hosts/${first}/config/file`, { dir, name, content });
  }
  const { template } = await call('POST', '/config/templates', { from: { hostId: first, dir, name } });
  if (template && group) {
    await call('PUT', `/config/templates/${template.id}`, {
      content: template.content,
      hostIds: [first, broken],
      groupIds: [group.id],
    });
  }
}

// Administration: accounts (random passwords, nobody signs in with them), tokens, notifications, approvals
for (const [name, role] of [
  ['operator', 'operator'],
  ['viewer', 'viewer'],
]) {
  await call('POST', '/users', { username: name, role, password: randomBytes(16).toString('hex') });
}
await call('POST', '/tokens', { name: 'Monitoring', scopes: ['read'], expiresInDays: 90 });
const mcp = await call('POST', '/tokens', {
  name: 'Assistant',
  scopes: ['read', 'write'],
  hostIds: [first],
  mcpOnly: true,
});
for (const [name, target] of [
  ['Chat', 'https://chat.example.com/hook'],
  ['Failing channel', 'https://broken.example.com/hook'],
]) {
  const { webhook } = await call('POST', '/webhooks', { name, kind: 'generic', target, onActions: true });
  if (webhook) await call('POST', `/webhooks/${webhook.id}/test`, {});
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const asked = { hostId: first, tokenId: mcp.token?.id ?? null, tokenName: 'Assistant', jail: 'sshd' };
app.db
  .insert(approvals)
  .values([
    { ...asked, action: 'ban', target: '203.0.113.120', reason: 'Seen on three machines', expiresAt: ago(-1440) },
    { ...asked, action: 'reload', reason: 'New filter', expiresAt: ago(-1440) },
    {
      ...asked,
      action: 'unban',
      target: '198.51.100.7',
      status: 'refused',
      createdAt: ago(300),
      expiresAt: ago(-1000),
      decidedAt: ago(290),
      decidedBy: username,
    },
  ])
  .run();

// A Cloudflare connection already at work, on the first machine with web jails
const webJails = (m: Machine) => m.jails.filter((jail) => /nginx|npm|recidive/.test(jail));
const web = main.find((m) => webJails(m).length > 0);
if (web) {
  const made = await call('POST', '/cloudflare', {
    name: 'Cloudflare',
    method: 'list',
    scope: 'account',
    scopeId: '0'.repeat(32),
    token: 'demo'.repeat(6),
    listName: 'banviewr',
    sources: [{ hostId: idOf(web.name), jails: webJails(web) }],
  });
  if (made.target) await call('PATCH', `/cloudflare/${made.target.id}`, { enabled: true });
}

await wait(500);
console.log(`Test server ready on port ${PORT}: ${[...main, ...SITUATIONS].map((m) => m.name).join(', ')}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(0));
