// The release's signature: Ed25519 over its version and its SHA256SUMS, made by scripts/sign-release.mjs
// with a key kept out of the repository and of GitHub. Agents and install-agent.sh carry the public keys, so files swapped on the
// release page (an account or a token taken over) are refused. Node builtins only: scripts/ runs it too.
import { createPublicKey, verify } from 'node:crypto';
import keys from './releaseKeys.json' with { type: 'json' };

// Base64 SPKI, written by scripts/release-key.mjs, in install-agent.sh as well. Several are accepted: to
// change keys, add the new one, let the agents update, then sign with it.
export const RELEASE_KEYS: readonly string[] = keys;

// The version is signed too: an older release, genuine, cannot be served as a newer one
export const releaseMessage = (version: string, sums: string) => Buffer.from(`BanviewR release ${version}\n${sums}`);

// signature: the content of SHA256SUMS.sig, base64. False without any key: nothing passes unchecked.
export function isReleaseSigned(version: string, sums: string, signature: string, accepted = RELEASE_KEYS) {
  const bytes = Buffer.from(signature.trim(), 'base64');
  const message = releaseMessage(version, sums);
  return accepted.some((key) =>
    verify(null, message, createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }), bytes),
  );
}
