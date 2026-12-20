import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RELEASE_KEYS } from './releaseSignature.ts';

const SUMS = `${'a'.repeat(64)}  banviewr-agent-linux-amd64\n`;
const keysOf = (installer: string) => /^RELEASE_KEYS="(.*)"$/m.exec(installer)?.[1]?.split(' ').filter(Boolean);

let dir: string;
let repo: string;
// The two scripts in a copy of the repository: the real keys are never touched
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bvr-sign-'));
  repo = join(dir, 'repo');
  mkdirSync(join(repo, 'server'), { recursive: true });
  cpSync('scripts', join(repo, 'scripts'), { recursive: true });
  cpSync('server/releaseSignature.ts', join(repo, 'server', 'releaseSignature.ts'));
  writeFileSync(join(repo, 'package.json'), '{"type":"module"}');
  writeFileSync(join(repo, 'server', 'releaseKeys.json'), '[]\n');
  const installer = join(repo, 'scripts', 'install-agent.sh');
  writeFileSync(installer, readFileSync(installer, 'utf8').replace(/^RELEASE_KEYS=.*$/m, 'RELEASE_KEYS=""'));
  writeFileSync(join(dir, 'SHA256SUMS'), SUMS);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (script: string, args: string[], env = {}) =>
  spawnSync(process.execPath, [join(repo, 'scripts', script), ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
const pem = (name: string) => readFileSync(join(dir, 'keys', name), 'utf8');
const signWith = (key: string, version = '1.2.3') =>
  run('sign-release.mjs', [version, join(dir, 'SHA256SUMS')], { RELEASE_SIGNING_KEY: key });

// install-agent.sh's own function, run alone
function installerAccepts(version: string) {
  const installer = readFileSync(join(repo, 'scripts', 'install-agent.sh'), 'utf8');
  const body = /^check_signature\(\) \{[\s\S]*?^\}/m.exec(installer)?.[0];
  const script = `set -eu
fail() { echo "$*" >&2; exit 9; }
RELEASE_KEYS="${keysOf(installer)?.join(' ')}"
${body}
check_signature "$1" "$2"`;
  return spawnSync('sh', ['-c', script, 'sh', version, dir], { encoding: 'utf8' });
}

describe('release signature', () => {
  it('has the same public keys in the agent and in the installer', () => {
    expect(keysOf(readFileSync('scripts/install-agent.sh', 'utf8'))).toEqual([...RELEASE_KEYS]);
  });

  it('goes from the keys made once to a signature the installer accepts', () => {
    expect(run('release-keys.mjs', [join(dir, 'keys')]).status).toBe(0);
    expect(statSync(join(dir, 'keys', 'release.pem')).mode & 0o777).toBe(0o600);
    for (const name of ['release.pem', 'release-spare.pem']) {
      expect(signWith(pem(name)).status).toBe(0);
      expect(installerAccepts('1.2.3').status).toBe(0);
      expect(installerAccepts('1.2.4').status).toBe(1);
    }
    writeFileSync(join(dir, 'SHA256SUMS'), SUMS.replace('a', 'b'));
    expect(installerAccepts('1.2.3').status).toBe(1);
    writeFileSync(join(dir, 'SHA256SUMS.sig'), '');
    expect(installerAccepts('1.2.3').status).toBe(1);

    // Not a second time: agents out there only know the first ones
    expect(run('release-keys.mjs', [join(dir, 'other')]).status).toBe(1);
  });

  it('does not sign with a key agents do not carry, nor write private keys in the repository', () => {
    expect(run('release-keys.mjs', [join(repo, 'keys')]).stderr).toContain('outside the repository');
    expect(run('release-keys.mjs', [join(dir, 'keys')]).status).toBe(0);
    const { privateKey } = generateKeyPairSync('ed25519');
    expect(signWith(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()).stderr).toContain('would refuse');
    expect(signWith('').status).toBe(1);
  });

  it('lets nothing through an installer without a key', () => {
    writeFileSync(join(dir, 'SHA256SUMS.sig'), 'AAAA\n');
    const res = installerAccepts('1.2.3');
    expect(res.status).toBe(9);
    expect(res.stderr).toContain('no release key');
  });

  it('is valid shell', () => {
    execFileSync('sh', ['-n', 'scripts/install-agent.sh']);
  });
});
