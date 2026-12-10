import { createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { derToPem } from './agentPin.ts';

// HTTPS for agents that reach the central by IP, without a domain or a certificate authority: the
// central makes its own certificate once, and an agent trusts that certificate only, by the
// SHA-256 fingerprint given in its install command (pinning). Nobody on the way can then read the
// traffic or pose as the central. This port serves the agent's two routes and nothing else.

export const AGENT_PATHS = /^\/api\/agents\/(enroll|connect)(\?|$)/;

// A few DER pieces, enough for one self-signed certificate
function length(n: number) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
function oid(dotted: string) {
  const [a = 0, b = 0, ...rest] = dotted.split('.').map(Number);
  const bytes = [a * 40 + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}
// UTCTime, YYMMDDHHMMSSZ: enough until 2049
const utcTime = (d: Date) => tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`));

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const YEARS = 10;

// A self-signed ECDSA P-256 certificate, CA:true so that the agent can hold it as its only trust anchor
// ipv4: written as a subjectAltName too, for a client that checks the address (tests)
export function makeCertificate(commonName = 'BanviewR central', ipv4?: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const name = seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(commonName)))));
  const now = new Date();
  const until = new Date(now);
  until.setUTCFullYear(now.getUTCFullYear() + YEARS);
  const serial = randomBytes(16);
  // DER wants the shortest positive integer: a first byte of 0x40 to 0x7f is never a sign byte nor a
  // leading zero (a zero there made about one certificate in 256 unreadable)
  serial[0] = ((serial[0] ?? 0) & 0x3f) | 0x40;
  const basicConstraints = seq(
    oid('2.5.29.19'),
    tlv(0x01, Buffer.from([0xff])),
    tlv(0x04, seq(tlv(0x01, Buffer.from([0xff])))),
  );
  const extensions = [basicConstraints];
  if (ipv4) {
    const ip = Buffer.from(ipv4.split('.').map(Number));
    extensions.push(seq(oid('2.5.29.17'), tlv(0x04, seq(tlv(0x87, ip)))));
  }
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, serial),
    ECDSA_SHA256,
    name,
    seq(utcTime(new Date(now.getTime() - 60_000)), utcTime(until)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...extensions)),
  );
  const signature = sign('sha256', tbs, privateKey);
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), signature));
  return {
    cert: derToPem(der),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export type AgentTls = { key: string; cert: string; fingerprint: string };

// Made on the first start, kept in DATA_DIR/agent-tls: a new one would cut every pinned agent off
export function loadAgentTls(dataDir: string): AgentTls {
  const dir = join(dataDir, 'agent-tls');
  const keyFile = join(dir, 'key.pem');
  const certFile = join(dir, 'cert.pem');
  if (!existsSync(keyFile) || !existsSync(certFile)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const made = makeCertificate();
    writeFileSync(keyFile, made.key, { mode: 0o600 });
    writeFileSync(certFile, made.cert);
    chmodSync(keyFile, 0o600);
  }
  const key = readFileSync(keyFile, 'utf8');
  const cert = readFileSync(certFile, 'utf8');
  // A key that does not parse fails here, at start, not at the first agent
  createPrivateKey(key);
  return { key, cert, fingerprint: new X509Certificate(cert).fingerprint256 };
}

// Only the agent's routes, with no X-Forwarded-* header: nothing stands in front of this port
function clean(req: IncomingMessage) {
  for (const name of Object.keys(req.headers)) {
    if (name.startsWith('x-forwarded-') || name === 'forwarded') delete req.headers[name];
  }
  return AGENT_PATHS.test(req.url ?? '');
}

export function startAgentTlsServer(app: FastifyInstance, tls: AgentTls, port: number, host: string) {
  const server: Server = createServer({ key: tls.key, cert: tls.cert, minVersion: 'TLSv1.2' });
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (clean(req)) return app.routing(req, res);
    res.writeHead(404).end();
  });
  // @fastify/websocket takes upgrades from the main server: hand them over
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (clean(req)) app.server.emit('upgrade', req, socket, head);
    else socket.destroy();
  });
  // Closed with the main server (app.close() at shutdown)
  app.server.once('close', () => {
    server.closeAllConnections();
    server.close();
  });
  return new Promise<Server>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}
