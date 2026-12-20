import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Secrets the server must read back (two-factor secrets), kept encrypted in the database: AES-256-GCM,
// with a key in its own file. A copy of the database alone gives nothing.
const PREFIX = 'v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Made on the first start. A file that is there but not a key stops the start: writing another one over
// it would lose every secret for good.
export function loadSecretKey(dataDir: string) {
  const file = join(dataDir, 'secret.key');
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, `${randomBytes(32).toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
  }
  if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  if (key.length !== 32) throw new Error(`${file} is not a 32-byte key in base64: put the right file back`);
  return key;
}

export const isSealed = (stored: string) => stored.startsWith(PREFIX);

// context ties the result to its place: moved to another row or column, it does not open
export function sealSecret(key: Buffer, text: string, context: string) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

// Text that was never sealed comes back as it is; null when the key is not the one that sealed it
export function openSecret(key: Buffer, stored: string, context: string) {
  if (!isSealed(stored)) return stored;
  const raw = Buffer.from(stored.slice(PREFIX.length), 'base64url');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
      .setAAD(Buffer.from(context))
      .setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
