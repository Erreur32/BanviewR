import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canSelfUpdate, selfUpdate } from './agentUpdate.ts';
import { releaseMessage } from './releaseSignature.ts';

const FILE = 'banviewr-agent-linux-amd64';
// A "binary" that answers --version like the real one
const fakeBinary = (version: string) => `#!/bin/sh\necho ${version}\n`;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const signer = generateKeyPairSync('ed25519');
const next = generateKeyPairSync('ed25519');
const stranger = generateKeyPairSync('ed25519');
const keys = [signer, next].map((k) => k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));

let dir: string;
let binary: string;
let server: Server;
let releases: string;
// What the release server serves, by path
let files: Record<string, string>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bvr-update-'));
  binary = join(dir, 'banviewr-agent');
  writeFileSync(binary, fakeBinary('0.41.0'), { mode: 0o755 });
  files = {};
  server = createServer((req, res) => {
    const body = files[req.url ?? ''];
    res.writeHead(body === undefined ? 404 : 200).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  releases = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
afterEach(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

function release(version: string, content = fakeBinary(version), sum = sha(content), by = signer) {
  files[`/v${version}/${FILE}`] = content;
  files[`/v${version}/SHA256SUMS`] = `${sha('other')}  banviewr-agent-linux-arm64\n${sum}  ${FILE}\n`;
  signRelease(version, by);
}
function signRelease(version: string, by = signer) {
  const sums = files[`/v${version}/SHA256SUMS`] as string;
  files[`/v${version}/SHA256SUMS.sig`] =
    `${sign(null, releaseMessage(version, sums), by.privateKey).toString('base64')}\n`;
}

const update = (version: string) => selfUpdate(version, { current: '0.41.0', binary, arch: 'x64', releases, keys });

describe('selfUpdate', () => {
  it('swaps in the release checked against SHA256SUMS, the previous binary kept', async () => {
    release('0.42.0');
    expect(await update('0.42.0')).toEqual({ from: '0.41.0', to: '0.42.0' });
    expect(readFileSync(binary, 'utf8')).toBe(fakeBinary('0.42.0'));
    expect(readFileSync(`${binary}.bak`, 'utf8')).toBe(fakeBinary('0.41.0'));
    expect(existsSync(`${binary}.new`)).toBe(false);
  });

  it('keeps the running binary when anything is off', async () => {
    release('0.42.0', fakeBinary('0.42.0'), sha('something else'));
    await expect(update('0.42.0')).rejects.toThrow('Checksum mismatch');
    // A file that does not say the version asked
    release('0.42.1', fakeBinary('6.6.6'));
    await expect(update('0.42.1')).rejects.toThrow('says 6.6.6');
    // Missing release
    await expect(update('0.43.0')).rejects.toThrow('HTTP 404');
    expect(readFileSync(binary, 'utf8')).toBe(fakeBinary('0.41.0'));
    expect(existsSync(`${binary}.new`)).toBe(false);
  });

  it('refuses a release that is not signed by a key it carries, before downloading the binary', async () => {
    const refused = async (version: string, message: string) => {
      // Served or not, the binary is never asked for
      delete files[`/v${version}/${FILE}`];
      await expect(update(version)).rejects.toThrow(message);
    };
    release('0.42.0', undefined, undefined, stranger);
    await refused('0.42.0', 'signature');
    // Sums changed after signing
    release('0.42.1');
    files['/v0.42.1/SHA256SUMS'] = `${sha('evil')}  ${FILE}\n`;
    await refused('0.42.1', 'signature');
    // A genuine older release served under a newer number
    release('0.42.2');
    for (const name of ['SHA256SUMS', 'SHA256SUMS.sig'])
      files[`/v0.43.0/${name}`] = files[`/v0.42.2/${name}`] as string;
    await refused('0.43.0', 'signature');
    // Empty, or missing
    release('0.44.0');
    files['/v0.44.0/SHA256SUMS.sig'] = '';
    await refused('0.44.0', 'signature');
    delete files['/v0.44.0/SHA256SUMS.sig'];
    await refused('0.44.0', 'HTTP 404');
    // An agent built without any key
    release('0.45.0');
    await expect(selfUpdate('0.45.0', { current: '0.41.0', binary, arch: 'x64', releases, keys: [] })).rejects.toThrow(
      'signature',
    );
    expect(readFileSync(binary, 'utf8')).toBe(fakeBinary('0.41.0'));
  });

  it('accepts any of the keys it carries', async () => {
    release('0.42.0', undefined, undefined, next);
    expect(await update('0.42.0')).toMatchObject({ to: '0.42.0' });
  });

  it('never goes back, takes a release number only, and needs a writable folder', async () => {
    release('0.40.0');
    await expect(update('0.40.0')).rejects.toThrow('newer version');
    await expect(update('0.41.0')).rejects.toThrow('newer version');
    await expect(update('0.42.0/../../evil')).rejects.toThrow();
    await expect(selfUpdate('0.42.0', { current: '0.41.0', binary, arch: 'ia32', releases })).rejects.toThrow(
      'No binary for ia32',
    );
    expect(canSelfUpdate(binary)).toBe(true);
    expect(canSelfUpdate(join(dir, 'missing', 'banviewr-agent'))).toBe(false);
  });
});
