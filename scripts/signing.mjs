// Shared by release-key.mjs and sign-release.mjs
import { homedir } from 'node:os';
import { join } from 'node:path';

export const signingKeyFile = () =>
  process.env.AGENT_SIGNING_KEY || join(homedir(), '.config', 'agent-signing', 'banviewr.key');

export function stop(message) {
  console.error(message);
  process.exit(1);
}
