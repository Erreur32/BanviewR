#!/usr/bin/env node
// Signs a release's SHA256SUMS, into SHA256SUMS.sig next to it (release.yml):
//   RELEASE_SIGNING_KEY=<PEM> node scripts/sign-release.mjs <version> <SHA256SUMS>
// Fails when agents would refuse the result: no key, or one whose public half they do not carry.
import { sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isReleaseSigned, releaseMessage } from '../server/releaseSignature.ts';

const [version, file] = process.argv.slice(2);
const key = process.env.RELEASE_SIGNING_KEY;
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !file || !key) {
  console.error('Usage: RELEASE_SIGNING_KEY=<PEM> node scripts/sign-release.mjs <x.y.z> <SHA256SUMS>');
  process.exit(1);
}
const sums = readFileSync(file, 'utf8');
const signature = sign(null, releaseMessage(version, sums), key).toString('base64');
if (!isReleaseSigned(version, sums, signature)) {
  console.error('This key is not one of server/releaseKeys.json: agents would refuse the release');
  process.exit(1);
}
writeFileSync(`${file}.sig`, `${signature}\n`);
console.log(`${file}.sig written for ${version}`);
