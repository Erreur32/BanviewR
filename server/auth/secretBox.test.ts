import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { testLocalHost } from '../test-utils.ts';
import { loadSecretKey, openSecret, sealSecret } from './secretBox.ts';
import { openTotpSecret, sealStoredSecrets } from './twoFactor.ts';

const CLEAR = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bvr-key-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('secret.key', () => {
  it('is made once, readable by its owner only', () => {
    const key = loadSecretKey(dir);
    expect(key).toHaveLength(32);
    expect(loadSecretKey(dir)).toEqual(key);
    chmodSync(join(dir, 'secret.key'), 0o644);
    loadSecretKey(dir);
    expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
  });

  it('is never written over when it is not a key', () => {
    writeFileSync(join(dir, 'secret.key'), 'broken');
    expect(() => loadSecretKey(dir)).toThrow(/not a 32-byte key/);
    expect(readFileSync(join(dir, 'secret.key'), 'utf8')).toBe('broken');
  });
});

describe('sealed secrets', () => {
  it('open only with their key, in their place, untouched', () => {
    const key = loadSecretKey(dir);
    const sealed = sealSecret(key, CLEAR, 'a:1');
    expect(sealed).not.toContain(CLEAR);
    expect(sealSecret(key, CLEAR, 'a:1')).not.toBe(sealed);
    expect(openSecret(key, sealed, 'a:1')).toBe(CLEAR);
    expect(openSecret(key, sealed, 'a:2')).toBeNull();
    expect(openSecret(Buffer.alloc(32, 1), sealed, 'a:1')).toBeNull();
    expect(openSecret(key, `${sealed.slice(0, -2)}AA`, 'a:1')).toBeNull();
    expect(openSecret(key, 'v1:', 'a:1')).toBeNull();
  });

  it('replaces the clear secrets of an older database, leaving no trace in its files', () => {
    const db = openDb(join(dir, 'banviewr.db'), testLocalHost);
    db.insert(users)
      .values([
        { username: 'admin', passwordHash: 'x', role: 'admin', totpSecret: CLEAR, totpEnabledAt: new Date() },
        { username: 'bob', passwordHash: 'x', role: 'viewer' },
      ])
      .run();
    const key = loadSecretKey(dir);
    expect(sealStoredSecrets(db, key)).toEqual({ sealed: 1, unreadable: [] });
    expect(sealStoredSecrets(db, key)).toEqual({ sealed: 0, unreadable: [] });
    const admin = db.select().from(users).where(eq(users.username, 'admin')).get();
    expect(openTotpSecret(key, admin?.id ?? 0, admin?.totpSecret ?? '')).toBe(CLEAR);
    const files = readdirSync(dir).filter((f) => f.startsWith('banviewr.db'));
    for (const file of files) expect(readFileSync(join(dir, file)).includes(CLEAR)).toBe(false);

    expect(sealStoredSecrets(db, Buffer.alloc(32, 1))).toEqual({ sealed: 0, unreadable: ['admin'] });
    db.$client.close();
  });
});
