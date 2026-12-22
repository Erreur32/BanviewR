#!/usr/bin/env node
// Signs a release and publishes it, on the machine that holds the key, once release.yml has made its draft:
//   node scripts/sign-release.mjs <x.y.z>
// The key never goes to GitHub: someone who takes over the account cannot sign. So what gets signed is
// checked first: release.yml must be green to its last job, and SHA256SUMS come from it, run on the commit
// this tag has HERE.
// AGENT_SIGNING_PASS_FILE=<file>: openssl reads the passphrase from that file instead of asking for it
// --only-sign <SHA256SUMS> [--passphrase-stdin]: signs that file and stops there (tests, repairs)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isReleaseSigned, releaseMessage } from '../server/releaseSignature.ts';
import { assertBuiltByRelease } from './attestation.mjs';
import { buildNotReady } from './releaseRun.ts';
import { GH, GIT, OPENSSL, signingKeyFile, stop } from './signing.mjs';

const [version = '', option, only] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version) || (option && (option !== '--only-sign' || !only))) {
  stop('Usage: node scripts/sign-release.mjs <x.y.z> [--only-sign <SHA256SUMS>]');
}
const tag = `v${version}`;
const work = mkdtempSync(join(tmpdir(), 'bvr-release-'));

// Where openssl gets the passphrase: asked for in the terminal by default. Only a path is passed on, never
// the passphrase, which would show in the process list
function passphraseSource() {
  if (process.argv.includes('--passphrase-stdin')) return ['-passin', 'stdin'];
  const file = process.env.AGENT_SIGNING_PASS_FILE;
  return file ? ['-passin', `file:${file}`] : [];
}

// Writes <file>.sig
function signSums(file) {
  const sums = readFileSync(file, 'utf8');
  const message = join(work, 'message');
  writeFileSync(message, releaseMessage(version, sums));
  const signature = execFileSync(
    OPENSSL,
    ['pkeyutl', '-sign', '-rawin', '-inkey', signingKeyFile(), '-in', message, ...passphraseSource()],
    { stdio: ['inherit', 'pipe', 'inherit'] },
  ).toString('base64');
  if (!isReleaseSigned(version, sums, signature)) {
    throw new Error('this key is not the one of server/releaseKeys.json: agents would refuse the release');
  }
  writeFileSync(`${file}.sig`, `${signature}\n`);
}

const run = (command, args) => execFileSync(command, args, { cwd: import.meta.dirname, encoding: 'utf8' });
const gh = (...args) => run(GH, args);

function assertBuildGreen() {
  const runs = `repos/{owner}/{repo}/actions/workflows/release.yml/runs?event=push&branch=${tag}&per_page=1`;
  const reason = buildNotReady(
    JSON.parse(gh('api', runs)).workflow_runs[0],
    run(GIT, ['rev-parse', `${tag}^{commit}`]).trim(),
  );
  if (reason) throw new Error(reason);
}

try {
  if (only) {
    signSums(only);
  } else {
    const { isDraft } = JSON.parse(gh('release', 'view', tag, '--json', 'isDraft'));
    if (!isDraft) throw new Error(`${tag} is published already`);
    assertBuildGreen();
    const file = join(work, 'SHA256SUMS');
    gh('release', 'download', tag, '--pattern', 'SHA256SUMS', '--dir', work);
    console.log(`SHA256SUMS built by ${await assertBuiltByRelease(readFileSync(file), tag)}`);
    signSums(file);
    gh('release', 'upload', tag, `${file}.sig`);
    gh('release', 'edit', tag, '--draft=false', '--latest');
    console.log(`${tag} signed and published`);
  }
} catch (err) {
  console.error(`Not signed: ${err.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
