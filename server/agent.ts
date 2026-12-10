// BanviewR agent: runs next to a fail2ban on another machine and serves it to a central BanviewR.
// It opens the connection itself (outbound only, nothing listens here) and answers reads; changes
// (ban, unban, jail start, stop and reload) only with AGENT_WRITE=true, each one written in its log.
//   CENTRAL_URL   https://banviewr.example.org (the central's address, as in a browser)
//   ENROLL_CODE   one-time code from the central's Instances page, needed for the first start
//   AGENT_WRITE   true lets the central change this fail2ban (default false: read-only)
//   AGENT_CONFIG  true lets the central read fail2ban's files here and, with AGENT_WRITE, change jail
//                 settings and .local files; read: the files only, secrets masked, no change (default false)
//   AGENT_BLOCKLISTS true, with AGENT_WRITE, lets the central load its blocklists into this machine's
//                 firewall (ipsets bvr-ag-*, default false). Off, the ones left from before are removed.
//   AGENT_LOGS    true lets the central read fail2ban's log here (attempts in progress, lines of an
//                 address, the log reader). Default false: the log names addresses and users.
//   AGENT_AUTO_UPDATE true lets the central update this binary agent to its own version: the agent
//                 downloads it from the project's releases and checks it (default false; the
//                 installer's --auto-update sets it and lets the service write its folder)
// The secret it gets for that code is kept in DATA_DIR/agent-secret. A self-signed central:
// NODE_EXTRA_CA_CERTS=/data/central-ca.pem, or its own certificate pinned (CENTRAL_FINGERPRINT, the
// central's AGENT_TLS_PORT). Plain http only with AGENT_ALLOW_INSECURE=true: a central reached
// by IP on a LAN, a VPN or a port open to this machine only.
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pino } from 'pino';
import WebSocket from 'ws';
import { z } from 'zod';
import pkg from '../package.json' with { type: 'json' };
import { enrollResult } from '../shared/agents.ts';
import { agentBlocklists, dropOwnSets } from './agentBlocklists.ts';
import { fetchPinnedCert, normalizeFingerprint, pinnedTls, postPinned } from './agentPin.ts';
import { answerCall, replyText } from './agentRpc.ts';
import { canSelfUpdate, selfUpdate } from './agentUpdate.ts';
import { config } from './config.ts';
import { localConnector } from './connectors/local.ts';
import { nodeSqlite, setSqliteDriver } from './connectors/sqliteDriver.ts';

setSqliteDriver(nodeSqlite);

// For the install script and for checking a downloaded binary, before any setting is read
if (process.argv.includes('--version')) {
  process.stdout.write(`${pkg.version}\n`);
  process.exit(0);
}

const env = z
  .object({
    CENTRAL_URL: z.url({ protocol: /^https?$/ }),
    ENROLL_CODE: z.string().trim().min(1).optional(),
    AGENT_ALLOW_INSECURE: z.stringbool().default(false),
    // A central reached by IP in https with its own certificate: that certificate's SHA-256
    CENTRAL_FINGERPRINT: z.string().trim().optional(),
    AGENT_WRITE: z.stringbool().default(false),
    AGENT_CONFIG: z.union([z.literal('read'), z.stringbool()]).default(false),
    AGENT_BLOCKLISTS: z.stringbool().default(false),
    AGENT_LOGS: z.stringbool().default(false),
    AGENT_AUTO_UPDATE: z.stringbool().default(false),
  })
  .parse(process.env);
// Decided on this machine only: the central cannot turn it on. READ_ONLY=true wins.
const write = env.AGENT_WRITE && !config.readOnly;
const configAccess = env.AGENT_CONFIG !== false;
const configWrite = env.AGENT_CONFIG === true;
// Loading a list writes the firewall: only with changes allowed too
const blocklistAccess = env.AGENT_BLOCKLISTS && write;

// The single binary (systemd, no Docker) or the Docker image: the central shows which
const runtime = process.getBuiltinModule('node:sea').isSea() ? 'binary' : 'container';
// A Docker agent is updated with its image: docker compose pull && docker compose up -d
const autoUpdate = env.AGENT_AUTO_UPDATE && runtime === 'binary' && canSelfUpdate(process.execPath);

const log = pino({ base: undefined });
const central = new URL(env.CENTRAL_URL);
if (central.protocol === 'http:' && !env.AGENT_ALLOW_INSECURE) {
  log.fatal(
    'CENTRAL_URL must be https: the agent secret and the bans would cross the network in clear. Set AGENT_ALLOW_INSECURE=true to accept it',
  );
  process.exit(1);
}
const fingerprint = env.CENTRAL_FINGERPRINT ? normalizeFingerprint(env.CENTRAL_FINGERPRINT) : null;
if (env.CENTRAL_FINGERPRINT && (!fingerprint || central.protocol !== 'https:')) {
  log.fatal('CENTRAL_FINGERPRINT must be a SHA-256 fingerprint (64 hex digits) and CENTRAL_URL https');
  process.exit(1);
}
const endpoint = (path: string) => new URL(path, central).toString();
// The pinned certificate's TLS options, once read (see pinCentral)
let tlsPin: ReturnType<typeof pinnedTls> | undefined;
const secretFile = join(config.dataDir, 'agent-secret');
const connector = localConnector(
  { socketPath: config.f2bSocket, dbPath: config.f2bDb, confPath: config.f2bConf },
  config.f2bClient,
);
const blocklists = blocklistAccess ? agentBlocklists(connector, central.hostname) : null;

const MAX_BACKOFF_MS = 60_000;
// The central pings every 30 s: past that without one, the link is dead
const SILENCE_MS = 75_000;

// The central's certificate, kept in DATA_DIR/central-cert.pem once its fingerprint matched
async function pinCentral(pinned: string) {
  const file = join(config.dataDir, 'central-cert.pem');
  let pem = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!pem || new X509Certificate(pem).fingerprint256 !== pinned) {
    pem = await fetchPinnedCert(central, pinned, 15_000);
    mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(file, pem);
  }
  tlsPin = pinnedTls(pem, pinned);
  log.info({ fingerprint: pinned }, 'Central certificate pinned');
}

async function postEnroll(code: string) {
  const headers = { Authorization: `Bearer ${code}` };
  if (tlsPin) return postPinned(endpoint('/api/agents/enroll'), headers, tlsPin, 15_000);
  const res = await fetch(endpoint('/api/agents/enroll'), {
    method: 'POST',
    headers,
    // Never follow the code to another address
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.json() };
}

async function enroll(code: string) {
  const { status, body: answer } = await postEnroll(code);
  const body = answer as { result?: { ok?: boolean; error?: string } };
  if (!body.result?.ok) throw new Error(body.result?.error ?? `Enrolment refused (HTTP ${status})`);
  const { secret, hostId } = enrollResult.parse(body.result);
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  // Written aside, owner only from its first byte, then renamed over the old one: a re-enrolment never
  // puts the new secret in a file that was readable by others
  const temp = `${secretFile}.new`;
  rmSync(temp, { force: true });
  writeFileSync(temp, secret, { mode: 0o600, flag: 'wx' });
  renameSync(temp, secretFile);
  log.info({ hostId }, 'Enrolled with the central');
  return secret;
}

const savedSecret = () => (existsSync(secretFile) ? readFileSync(secretFile, 'utf8').trim() : null);

let backoff = 1000;
// A code set in the environment is tried once more if the saved secret is refused (re-enrolment)
let codeLeft = env.ENROLL_CODE;

function connect(secret: string) {
  const ws = new WebSocket(endpoint('/api/agents/connect').replace(/^http/, 'ws'), {
    headers: { Authorization: `Bearer ${secret}` },
    handshakeTimeout: 10_000,
    maxPayload: 1024 * 1024,
    ...tlsPin,
  });
  let refused = false;
  let silence: NodeJS.Timeout | undefined;
  const alive = () => {
    clearTimeout(silence);
    silence = setTimeout(() => ws.terminate(), SILENCE_MS);
  };

  ws.on('open', () => {
    backoff = 1000;
    alive();
    ws.send(
      JSON.stringify({
        type: 'hello',
        version: pkg.version,
        write,
        config: configAccess,
        configWrite,
        blocklists: blocklistAccess,
        logs: env.AGENT_LOGS,
        runtime,
        autoUpdate,
      }),
    );
    log.info({ central: central.origin }, 'Connected to the central');
  });
  ws.on('ping', alive);
  ws.on('message', async (data, isBinary) => {
    if (isBinary) return;
    const reply = await answerCall(connector, data, {
      write,
      config: configAccess,
      configWrite,
      blocklists,
      logs: env.AGENT_LOGS,
      selfUpdate: autoUpdate ? updateTo : null,
      onWrite: ({ method, params, ok, error }) =>
        log.info({ method, params, ok, error }, ok ? 'Change made for the central' : 'Change refused or failed'),
    });
    if (reply && ws.readyState === WebSocket.OPEN) ws.send(replyText(reply));
  });
  ws.on('error', (err) => {
    refused = err.message.includes('401');
    log.warn({ err: err.message }, refused ? 'The central refused this agent secret' : 'Connection error');
  });
  ws.on('close', (code, reason) => {
    clearTimeout(silence);
    blocklists?.clear();
    if (code === 4001) refused = true;
    if (reason.length > 0) log.info({ code, reason: reason.toString() }, 'Connection closed');
    // The central no longer knows this agent (instance removed, secret replaced): nobody keeps its
    // lists up to date any more. A new enrolment loads them again.
    if (refused && blocklistAccess) {
      dropOwnSets(connector)
        .then((dropped) => dropped && log.info({ dropped }, 'Refused by the central: blocklists removed'))
        .catch(() => undefined);
    }
    void reconnect(secret, refused);
  });
}

// The new binary is in place: systemd (Restart=always) starts it once this one exits, after the
// reply has left
async function updateTo(version: string) {
  const done = await selfUpdate(version, { current: pkg.version, binary: process.execPath });
  log.info(done, 'Agent updated, restarting on the new version');
  setTimeout(() => process.exit(0), 1000);
  return done;
}

async function reconnect(secret: string, refused: boolean) {
  let next = secret;
  if (refused && codeLeft) {
    const code = codeLeft;
    codeLeft = undefined;
    next = await enroll(code).catch((err: Error) => {
      log.warn({ err: err.message }, 'Enrolment with ENROLL_CODE failed');
      return secret;
    });
  }
  const wait = backoff;
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
  setTimeout(() => connect(next), refused && next === secret ? MAX_BACKOFF_MS : wait);
}

async function main() {
  // For the uninstaller: the lists the central loaded here go away with the agent
  if (process.argv.includes('--drop-blocklists')) {
    const dropped = await dropOwnSets(connector);
    process.stdout.write(`${dropped} blocklist set(s) removed\n`);
    process.exit(0);
  }
  if (fingerprint) await pinCentral(fingerprint);
  let secret = savedSecret();
  if (!secret) {
    if (!codeLeft) {
      log.fatal('Not enrolled: set ENROLL_CODE to the code shown on the central (Instances, Add an agent)');
      process.exit(1);
    }
    const code = codeLeft;
    codeLeft = undefined;
    secret = await enroll(code);
  }
  if (!blocklistAccess) {
    const dropped = await dropOwnSets(connector).catch(() => 0);
    if (dropped) log.info({ dropped }, 'AGENT_BLOCKLISTS is off: blocklists left from before removed');
  }
  if (env.AGENT_AUTO_UPDATE && !autoUpdate) {
    log.warn(
      runtime === 'binary'
        ? 'AGENT_AUTO_UPDATE is on but this folder is read-only: run install-agent.sh again with --auto-update'
        : 'AGENT_AUTO_UPDATE only applies to the binary: update the Docker agent with its image',
    );
  }
  log.info(
    {
      version: pkg.version,
      autoUpdate,
      socket: config.f2bSocket,
      write,
      config: env.AGENT_CONFIG,
      blocklists: blocklistAccess,
      logs: env.AGENT_LOGS,
    },
    write ? 'BanviewR agent starting (AGENT_WRITE: changes allowed)' : 'BanviewR agent starting (read-only)',
  );
  connect(secret);
}

process.once('SIGTERM', () => process.exit(0));
process.once('SIGINT', () => process.exit(0));
main().catch((err: Error) => {
  log.fatal({ err: err.message }, 'Agent stopped');
  process.exit(1);
});
