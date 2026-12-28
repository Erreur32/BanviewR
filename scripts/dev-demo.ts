// Dev only: BanviewR with made-up machines, to try the pages without a fail2ban nor the production.
//
//   npm run dev:demo      # then http://localhost:5185, in place of npm run dev
//
// The server, the routes and the agents' link are the real ones; only fail2ban is played, by lists kept
// in memory: what is changed from the pages works, and is gone at the next start. One machine is local,
// one agent is on the local network, one comes from the Internet.
// DEMO_MACHINES=<file.json>: other machines, as MACHINES below (a private file, never committed).
// Sign in with TEST_LOGIN_USER and TEST_LOGIN_PASSWORD from .env.

import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import WebSocket from 'ws';
import pkg from '../package.json' with { type: 'json' };
import { answerCall, replyText } from '../server/agentRpc.ts';
import { AppError } from '../server/appError.ts';
import type { Fail2banConnector } from '../server/connectors/connector.ts';
import { hosts } from '../server/db/schema.ts';
import { openGeoIp } from '../server/geoip.ts';
import { buildTestApp, fakeConnector } from '../server/test-utils.ts';
import type { JailSettings, JailStatus } from '../shared/fail2ban.ts';
import type { FilterOrigin, StaleConfig } from '../shared/jailChecks.ts';
import { SAFE_RANGES } from '../shared/safeRanges.ts';
import { playCloudflare } from './demoCloudflare.ts';

// ip: where its agent connects from, null for the machine BanviewR runs on
type Machine = { name: string; ip: string | null; jails: string[]; ignoreip: string[] };
// Cloudflare's, banned by mistake on each machine with a web jail: the dashboard must say so
const CLOUDFLARE_IP = SAFE_RANGES.cloudflare.ranges[0]?.split('/')[0] ?? '';
const ATTACKERS = ['203.0.113.10', '203.0.113.24', '198.51.100.77'];
playCloudflare();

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

if (existsSync('.env')) process.loadEnvFile('.env');
const { TEST_LOGIN_USER: username, TEST_LOGIN_PASSWORD: password, DEMO_MACHINES, PORT = '3025' } = process.env;
if (!username || !password) throw new Error('TEST_LOGIN_USER and TEST_LOGIN_PASSWORD are needed in .env');
const machines: Machine[] = DEMO_MACHINES ? JSON.parse(readFileSync(DEMO_MACHINES, 'utf8')) : MACHINES;

const stale = (name: string, origin: FilterOrigin): StaleConfig => ({
  file: `filter.d/${name}.conf`,
  packaged: `filter.d/${name}.conf.dpkg-dist`,
  used: true,
  origin,
});
const STALE = [
  stale('apache-auth', { state: 'stock', version: '1.0.2', own: [] }),
  stale('sshd', { state: 'own', version: '1.0.2', own: ['allowipv6'] }),
  stale('my-app', { state: 'unknown', version: null, own: [] }),
];

function play({ jails, ignoreip }: Machine): Fail2banConnector {
  const settings = new Map<string, JailSettings>(
    jails.map((jail) => [jail, { bantime: 3600, findtime: 600, maxretry: 5, ignoreip: [...ignoreip] }]),
  );
  const held = (jail: string) => {
    const found = settings.get(jail);
    if (!found) throw new AppError('NOT_FOUND', 'No such jail');
    return found;
  };
  const status = (name: string): JailStatus => ({
    name,
    currentlyFailed: 0,
    totalFailed: 0,
    currentlyBanned: 0,
    totalBanned: 0,
    bannedIps: [],
    fileList: '/var/log/demo.log',
  });
  return fakeConnector({
    listJails: async () => jails.map(status),
    jail: async (name) => {
      held(name);
      return status(name);
    },
    jailConfigs: async () => [],
    activeBans: async () =>
      jails
        .filter((jail) => /nginx|npm/.test(jail))
        .flatMap((jail) => [CLOUDFLARE_IP, ...ATTACKERS].map((ip) => ({ ip, jail })))
        .map(({ ip, jail }) => ({ ip, jail, bannedAt: new Date().toISOString(), bantime: 3600, failures: 5 })),
    siteChecks: async () => ({
      files: 1,
      unreadable: 0,
      sites: jails.some((jail) => /nginx|npm/.test(jail))
        ? [{ site: 'shop.example.com', named: true, lines: 200, cloudflare: 180, state: 'masked' }]
        : [],
    }),
    // Filters kept through an upgrade, on the machines with several jails: each answer once
    jailChecks: async () => ({
      jails: jails.map((jail) => ({
        jail,
        state: 'quiet',
        source: 'file',
        files: 1,
        lines: 200,
        matched: 0,
        failures: 0,
        hint: null,
        detail: null,
      })),
      stale: jails.length < 3 ? [] : STALE,
    }),
    recentBans: async () => [],
    bansSince: async () => [],
    jailActions: async () => [],
    // A machine with few jails lets nobody read its firewall: the pages must say so
    firewall: async () =>
      jails.length < 3 ? { iptables: null, ipset: null, nft: null } : { iptables: '', ipset: '', nft: null },
    loglevel: async () => 'INFO',
    configWritable: async () => true,
    jailSettings: async (name) => structuredClone(held(name)),
    setJailSettings: async (name, { ignoreipAdd = [], ignoreipRemove = [], ...rest }) => {
      const jail = held(name);
      const kept = jail.ignoreip.filter((ip) => !ignoreipRemove.includes(ip));
      Object.assign(jail, rest, { ignoreip: [...new Set([...kept, ...ignoreipAdd])] });
      return { persisted: true };
    },
  });
}

const [local, ...remote] = machines;
if (!local) throw new Error('No machine');
const localFail2ban = play(local);
const app = await buildTestApp(
  { connect: () => localFail2ban, geo: openGeoIp('data/geoip'), secretKey: randomBytes(32) },
  // The agents below and Vite say who the client is
  { trustProxy: '127.0.0.1', logger: { level: 'warn' } },
);
app.db.update(hosts).set({ name: local.name }).where(eq(hosts.id, 1)).run();

const origin = { host: 'demo', origin: 'http://demo' };
const setup = await app.inject({
  method: 'POST',
  url: '/api/auth/setup',
  headers: origin,
  payload: { username, password },
});
const cookie = setup.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
if (!cookie) throw new Error(`Setup refused: ${setup.body}`);
await app.listen({ port: Number(PORT), host: '127.0.0.1' });

for (const machine of remote) {
  const created = await app.inject({
    method: 'POST',
    url: '/api/agents',
    headers: { ...origin, cookie },
    payload: { name: machine.name },
  });
  const enrolled = await app.inject({
    method: 'POST',
    url: '/api/agents/enroll',
    headers: { authorization: `Bearer ${created.json().result.code}` },
  });
  const fail2ban = play(machine);
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/api/agents/connect`, {
    headers: {
      authorization: `Bearer ${enrolled.json().result.secret}`,
      ...(machine.ip ? { 'x-forwarded-for': machine.ip } : {}),
    },
  });
  socket.on('open', () =>
    socket.send(
      JSON.stringify({
        type: 'hello',
        version: pkg.version,
        write: true,
        config: true,
        blocklists: false,
        logs: false,
        runtime: 'binary',
        autoUpdate: false,
      }),
    ),
  );
  socket.on('message', async (data) => {
    const reply = await answerCall(fail2ban, data.toString(), { write: true, config: true });
    if (reply) socket.send(replyText(reply));
  });
  socket.on('error', (err) => console.error(`${machine.name}:`, err.message));
  await once(socket, 'open');
}

// A Cloudflare connection already at work, on the first machine with web jails
const webJails = (m: Machine) => m.jails.filter((jail) => /nginx|npm|recidive/.test(jail));
const web = machines.find((m) => webJails(m).length > 0);
const webId = app.db
  .select()
  .from(hosts)
  .all()
  .find((h) => h.name === web?.name)?.id;
if (web && webId) {
  const made = await app.inject({
    method: 'POST',
    url: '/api/cloudflare',
    headers: { ...origin, cookie },
    payload: {
      name: 'Cloudflare',
      method: 'list',
      scope: 'account',
      scopeId: '0'.repeat(32),
      token: 'demo'.repeat(6),
      listName: 'banviewr',
      sources: [{ hostId: webId, jails: webJails(web) }],
    },
  });
  await app.inject({
    method: 'PATCH',
    url: `/api/cloudflare/${made.json().result.target.id}`,
    headers: { ...origin, cookie },
    payload: { enabled: true },
  });
}
console.log(`Demo ready on port ${PORT}: ${machines.map((m) => m.name).join(', ')}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(0));
