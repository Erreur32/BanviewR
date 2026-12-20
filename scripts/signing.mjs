// Shared by release-key.mjs, sign-release.mjs and attestation.mjs
import { homedir } from 'node:os';
import { join } from 'node:path';

// Full paths: the passphrase is typed into openssl, another program of that name in PATH must not get it
export const OPENSSL = '/usr/bin/openssl';
export const GH = '/usr/bin/gh';
export const GIT = '/usr/bin/git';

export const signingKeyFile = () =>
  process.env.AGENT_SIGNING_KEY || join(homedir(), '.config', 'agent-signing', 'banviewr.key');

export function stop(message) {
  console.error(message);
  process.exit(1);
}
