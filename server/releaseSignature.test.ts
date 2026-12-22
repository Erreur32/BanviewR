import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildNotReady } from '../scripts/releaseRun.ts';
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

const PASS = 'four-words-fixture';
const keyFile = () => join(dir, 'keys', 'banviewr.key');
const run = (script: string, args: string[], input = '', key = keyFile(), passFile = '') =>
  spawnSync(process.execPath, [join(repo, 'scripts', script), ...args], {
    env: { ...process.env, AGENT_SIGNING_KEY: key, AGENT_SIGNING_PASS_FILE: passFile },
    encoding: 'utf8',
    input,
  });
const makeKey = () => run('release-key.mjs', ['--passphrase-stdin'], `${PASS}\n${PASS}\n`);
const signSums = (pass = PASS, key = keyFile()) =>
  run('sign-release.mjs', ['1.2.3', '--only-sign', join(dir, 'SHA256SUMS'), '--passphrase-stdin'], `${pass}\n`, key);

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

describe('release build', () => {
  const green = { head_sha: 'abc', status: 'completed', conclusion: 'success' };

  it('is ready only when the run of this very commit is green to the end', () => {
    expect(buildNotReady(green, 'abc')).toBeNull();
    expect(buildNotReady(undefined, 'abc')).toContain('no run');
    expect(buildNotReady(green, 'def')).toContain('the tag is def here');
    expect(buildNotReady({ ...green, status: 'in_progress', conclusion: null }, 'abc')).toContain('not finished');
    expect(buildNotReady({ ...green, conclusion: 'failure' }, 'abc')).toContain('not green (failure)');
    expect(buildNotReady({ ...green, conclusion: 'cancelled' }, 'abc')).toContain('not green');
  });
});

describe('release signature', () => {
  it('has the same public keys in the agent and in the installer', () => {
    expect(keysOf(readFileSync('scripts/install-agent.sh', 'utf8'))).toEqual([...RELEASE_KEYS]);
  });

  it('goes from the key made once to a signature the installer accepts', () => {
    expect(makeKey()).toMatchObject({ status: 0 });
    expect(statSync(keyFile()).mode & 0o777).toBe(0o600);
    expect(readFileSync(keyFile(), 'utf8')).toContain('BEGIN ENCRYPTED PRIVATE KEY');
    expect(signSums()).toMatchObject({ status: 0 });
    expect(installerAccepts('1.2.3').status).toBe(0);
    expect(installerAccepts('1.2.4').status).toBe(1);
    writeFileSync(join(dir, 'SHA256SUMS'), SUMS.replace('a', 'b'));
    expect(installerAccepts('1.2.3').status).toBe(1);
    writeFileSync(join(dir, 'SHA256SUMS.sig'), '');
    expect(installerAccepts('1.2.3').status).toBe(1);
  });

  it('never replaces a key, the private file or the public one', () => {
    expect(makeKey().status).toBe(0);
    const before = readFileSync(keyFile(), 'utf8');
    expect(makeKey().stderr).toContain('release key already');
    writeFileSync(join(repo, 'server', 'releaseKeys.json'), '[]');
    expect(makeKey().stderr).toContain('exists already');
    expect(readFileSync(keyFile(), 'utf8')).toBe(before);
  });

  it('leaves nothing behind when the passphrase typed again is another one', () => {
    const result = run('release-key.mjs', ['--passphrase-stdin'], `${PASS}\nanother-fixture\n`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No key made');
    expect(readdirSync(join(dir, 'keys'))).toEqual([]);
    expect(readFileSync(join(repo, 'server', 'releaseKeys.json'), 'utf8').trim()).toBe('[]');
  });

  it('does not sign with a wrong passphrase, nor with a key agents do not carry', () => {
    expect(makeKey().status).toBe(0);
    expect(signSums('wrong-fixture').status).toBe(1);
    const stranger = join(dir, 'stranger.key');
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(stranger, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    expect(signSums(PASS, stranger).stderr).toContain('would refuse');
    expect(existsSync(join(dir, 'SHA256SUMS.sig'))).toBe(false);
  });

  it('signs with the passphrase kept in a file, and not with a wrong one', () => {
    expect(makeKey().status).toBe(0);
    const passFile = join(dir, 'banviewr.pass');
    const sign = () =>
      run('sign-release.mjs', ['1.2.3', '--only-sign', join(dir, 'SHA256SUMS')], '', keyFile(), passFile);
    writeFileSync(passFile, 'wrong-fixture\n');
    expect(sign().status).toBe(1);
    expect(existsSync(join(dir, 'SHA256SUMS.sig'))).toBe(false);
    writeFileSync(passFile, `${PASS}\n`);
    expect(sign()).toMatchObject({ status: 0 });
    expect(installerAccepts('1.2.3').status).toBe(0);
  });

  it('lets nothing through an installer without a key', () => {
    writeFileSync(join(dir, 'SHA256SUMS.sig'), 'AAAA\n');
    const res = installerAccepts('1.2.3');
    expect(res.status).toBe(9);
    expect(res.stderr).toContain('no release key');
  });

  it('is valid shell', () => {
    expect(spawnSync('sh', ['-n', 'scripts/install-agent.sh']).status).toBe(0);
  });
});
