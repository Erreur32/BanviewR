import { request } from 'node:https';
import { isIP } from 'node:net';
import { type PeerCertificate, connect as tlsConnect } from 'node:tls';

// The agent's side of a central reached by IP in HTTPS: it trusts one certificate, the one whose
// SHA-256 fingerprint came with its install command, and nothing else (no CA, no name check).

export const derToPem = (der: Buffer) =>
  `-----BEGIN CERTIFICATE-----\n${(der.toString('base64').match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`;

// AB:CD:... in upper case, from any spelling of the 32 bytes
export function normalizeFingerprint(text: string) {
  const hex = text.toUpperCase().replace(/[^0-9A-F]/g, '');
  return hex.length === 64 ? (hex.match(/../g) ?? []).join(':') : null;
}

// Once, before anything is sent: the certificate the central shows, kept only if it is the pinned one
export function fetchPinnedCert(url: URL, fingerprint: string, timeoutMs: number) {
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  return new Promise<string>((resolve, reject) => {
    const socket = tlsConnect({
      host,
      port: Number(url.port) || 443,
      servername: isIP(host) ? undefined : host,
      // Checked by fingerprint just below, before a single byte goes out
      rejectUnauthorized: false,
    });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('Timeout')));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      socket.destroy();
      if (cert.fingerprint256 !== fingerprint) {
        reject(
          new Error(`The central's certificate does not match CENTRAL_FINGERPRINT (it shows ${cert.fingerprint256})`),
        );
        return;
      }
      resolve(derToPem(cert.raw));
    });
  });
}

// For https and wss: that certificate as the only trust anchor, its fingerprint checked again
export const pinnedTls = (pem: string, fingerprint: string) => ({
  ca: pem,
  checkServerIdentity: (_host: string, cert: PeerCertificate) =>
    cert.fingerprint256 === fingerprint ? undefined : new Error("The central's certificate changed"),
});

// fetch() takes no TLS options: the enrolment POST over a pinned connection, its JSON answer
export function postPinned(url: string, headers: Record<string, string>, tls: object, timeoutMs: number) {
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const req = request(url, { method: 'POST', headers, timeout: timeoutMs, ...tls }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        text += chunk;
      });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) });
        } catch {
          reject(new Error(`Enrolment refused (HTTP ${res.statusCode})`));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
    req.end();
  });
}

// The central answered 401 to this agent's secret. The exact message of ws: an address or a port holding
// "401" in a network error (connect ECONNREFUSED ...:4010) is an outage, not a refusal.
export const isRefusal = (err: Error) => err.message === 'Unexpected server response: 401';
