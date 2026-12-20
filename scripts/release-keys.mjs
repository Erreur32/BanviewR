#!/usr/bin/env node
// Makes the two keys that sign releases (the one in use and a spare), once:
//   node scripts/release-keys.mjs <folder outside the repository>
// The private keys go to that folder (mode 600) and are never shown; the public ones are written in
// server/releaseKeys.json and scripts/install-agent.sh, to commit.
// Then: release.pem in the secret RELEASE_SIGNING_KEY of the GitHub environment "release-signing",
// both files on an offline medium, and the folder erased.
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const KEYS = join(root, 'server', 'releaseKeys.json');
const INSTALLER = join(root, 'scripts', 'install-agent.sh');
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

if (!process.argv[2]) stop('Usage: node scripts/release-keys.mjs <folder outside the repository>');
const folder = resolve(process.argv[2]);
const inside = relative(root, folder);
if (!inside.startsWith('..') && !isAbsolute(inside)) stop('Choose a folder outside the repository');
if (JSON.parse(readFileSync(KEYS, 'utf8')).length > 0) {
  stop('There are release keys already: new ones would cut off every agent that knows these');
}
const installer = readFileSync(INSTALLER, 'utf8');
if (!installer.includes('\nRELEASE_KEYS=""\n')) stop('install-agent.sh has no empty RELEASE_KEYS line');

mkdirSync(folder, { recursive: true, mode: 0o700 });
const publicKeys = ['release.pem', 'release-spare.pem'].map((name) => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // wx: never over a key that is there
  writeFileSync(join(folder, name), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
});
writeFileSync(KEYS, `${JSON.stringify(publicKeys, null, 2)}\n`);
writeFileSync(INSTALLER, installer.replace('\nRELEASE_KEYS=""\n', `\nRELEASE_KEYS="${publicKeys.join(' ')}"\n`));
console.log(`Private keys in ${folder}, public keys written in server/releaseKeys.json and scripts/install-agent.sh`);
