#!/usr/bin/env node
// Makes the key that signs releases, once, on the machine that will sign them, in a terminal:
//   node scripts/release-key.mjs
// openssl asks for a passphrase and writes the private key, encrypted with it, outside any repository:
// ~/.config/agent-signing/banviewr.key (or AGENT_SIGNING_KEY). The public key goes in
// server/releaseKeys.json and scripts/install-agent.sh, to commit. Keep a copy of the file and the
// passphrase elsewhere: without them, every agent must be installed again with a new key.
// --passphrase-stdin: the passphrase on the first line of the input, twice (no terminal)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { signingKeyFile, stop } from './signing.mjs';

const root = resolve(import.meta.dirname, '..');
const KEYS = join(root, 'server', 'releaseKeys.json');
const INSTALLER = join(root, 'scripts', 'install-agent.sh');
const fromStdin = process.argv[2] === '--passphrase-stdin';
const file = signingKeyFile();

if (JSON.parse(readFileSync(KEYS, 'utf8')).length > 0) {
  stop('There is a release key already: another one would cut off every agent that knows this one');
}
if (existsSync(file)) stop(`${file} exists already: nothing changed`);
const installer = readFileSync(INSTALLER, 'utf8');
if (!installer.includes('\nRELEASE_KEYS=""\n')) stop('install-agent.sh has no empty RELEASE_KEYS line');

mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
process.umask(0o077);
const made = `${file}.new`;
const pass = (option) => (fromStdin ? [option, 'stdin'] : []);
// Ctrl+C stops openssl; this script stays up to remove the unfinished key
process.on('SIGINT', () => {});

// Read back with the passphrase typed again: a typo shows now, not at the first release
function readPublicKey() {
  for (let left = fromStdin ? 0 : 2; ; left--) {
    try {
      const args = ['pkey', '-in', made, '-pubout', '-outform', 'DER', ...pass('-passin')];
      return execFileSync('openssl', args, { stdio: ['inherit', 'pipe', 'pipe'] }).toString('base64');
    } catch {
      if (left === 0) throw new Error('the passphrase typed to check the key does not open it');
      console.error(`Not the passphrase chosen above. Tries left: ${left}`);
    }
  }
}

let failure;
try {
  if (!fromStdin) console.log('Choose a long passphrase (four random words), typed twice, then once more to check it.');
  execFileSync('openssl', ['genpkey', '-algorithm', 'ed25519', '-aes-256-cbc', '-out', made, ...pass('-pass')], {
    stdio: 'inherit',
  });
  const publicKey = readPublicKey();
  renameSync(made, file);
  writeFileSync(KEYS, `${JSON.stringify([publicKey], null, 2)}\n`);
  writeFileSync(INSTALLER, installer.replace('\nRELEASE_KEYS=""\n', `\nRELEASE_KEYS="${publicKey}"\n`));
} catch (err) {
  failure = err;
} finally {
  rmSync(made, { force: true });
}
if (failure) stop(`No key made: ${failure.message}`);
console.log(`Private key: ${file}\nPublic key written in server/releaseKeys.json and scripts/install-agent.sh`);
