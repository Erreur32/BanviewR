import { X509Certificate } from 'node:crypto';
import { createServer, request, type Server } from 'node:https';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchPinnedCert, normalizeFingerprint, pinnedTls } from './agentPin.ts';
import { makeCertificate } from './agentTls.ts';

let server: Server | undefined;
afterEach(() => new Promise((resolve) => (server ? server.close(resolve) : resolve(null))));

function serve() {
  const tls = makeCertificate();
  server = createServer({ key: tls.key, cert: tls.cert }, (_req, res) => res.end('pong'));
  return new Promise<{ port: number; fingerprint: string }>((resolve) =>
    server?.listen(0, '127.0.0.1', () => {
      const address = server?.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : 0,
        fingerprint: new X509Certificate(tls.cert).fingerprint256,
      });
    }),
  );
}

const get = (port: number, options: object) =>
  new Promise<string>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/', ...options }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
    req.end();
  });

describe('agent TLS by pinned certificate', () => {
  it('makes a valid self-signed certificate', () => {
    const { cert } = makeCertificate();
    const x509 = new X509Certificate(cert);
    expect(x509.verify(x509.publicKey)).toBe(true);
    expect(x509.ca).toBe(true);
    expect(new Date(x509.validTo).getFullYear()).toBeGreaterThanOrEqual(new Date().getFullYear() + 9);
  });

  it('trusts the pinned certificate only', async () => {
    const { port, fingerprint } = await serve();
    const url = new URL(`https://127.0.0.1:${port}`);
    const pem = await fetchPinnedCert(url, fingerprint, 2000);
    expect(await get(port, pinnedTls(pem, fingerprint))).toBe('pong');
    // Without the pin, the usual checks refuse it
    await expect(get(port, {})).rejects.toThrow();
    // Another fingerprint: refused before anything is sent
    const other = normalizeFingerprint('00'.repeat(32)) ?? '';
    await expect(fetchPinnedCert(url, other, 2000)).rejects.toThrow(/does not match/);
    await expect(get(port, pinnedTls(pem, other))).rejects.toThrow(/changed/);
  });

  it('reads a fingerprint however it is written', () => {
    expect(normalizeFingerprint('ab'.repeat(32))).toBe(Array(32).fill('AB').join(':'));
    expect(normalizeFingerprint('ab:cd')).toBeNull();
  });
});

describe('the self-signed certificate', () => {
  it('is always readable, whatever its random serial', () => {
    // A bad serial came about once in 256: 2000 tries catch it every time
    for (let i = 0; i < 2000; i++) expect(() => new X509Certificate(makeCertificate('x').cert)).not.toThrow();
  });
});
