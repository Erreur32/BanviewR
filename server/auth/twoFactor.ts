import { and, eq, isNotNull, lt } from 'drizzle-orm';
import { AppError } from '../appError.ts';
import type { Db } from '../db/index.ts';
import { loginChallenges, recoveryCodes, users } from '../db/schema.ts';
import { newSecret, sha256 } from './crypto.ts';
import { isSealed, openSecret, sealSecret } from './secretBox.ts';
import { isTotpCode, newRecoveryCodes, normalizeRecoveryCode, verifyTotp } from './totp.ts';

type User = typeof users.$inferSelect;

// Time to type the code after the password, and wrong codes allowed on one challenge
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const CHALLENGE_MAX_ATTEMPTS = 5;

export const hasTwoFactor = (user: User) => user.totpEnabledAt !== null && user.totpSecret !== null;

// Sealed for this account: the same text copied to another row does not open
const sealedFor = (userId: number) => `users.totp_secret:${userId}`;
export const sealTotpSecret = (key: Buffer, userId: number, secret: string) =>
  sealSecret(key, secret, sealedFor(userId));
// null: sealed with a key that is gone (data/secret.key lost or replaced)
export const openTotpSecret = (key: Buffer, userId: number, stored: string) =>
  openSecret(key, stored, sealedFor(userId));

export const totpKeyLost = () =>
  new AppError(
    'TOTP_KEY_LOST',
    'The key that reads two-factor secrets (secret.key) was lost or replaced: use a recovery code',
  );

// At start: secrets written in clear by versions up to 0.63.1 are sealed. Says which accounts have
// one that no longer opens.
export function sealStoredSecrets(db: Db, key: Buffer) {
  const rows = db
    .select({ id: users.id, username: users.username, secret: users.totpSecret })
    .from(users)
    .where(isNotNull(users.totpSecret))
    .all();
  const clear = rows.filter((r) => r.secret && !isSealed(r.secret));
  if (clear.length > 0) {
    // Overwritten with zeros, then the journal emptied: the old text does not stay in the files
    db.$client.pragma('secure_delete = ON');
    db.transaction((tx) => {
      for (const { id, secret } of clear) {
        tx.update(users)
          .set({ totpSecret: sealTotpSecret(key, id, secret as string) })
          .where(eq(users.id, id))
          .run();
      }
    });
    db.$client.pragma('wal_checkpoint(TRUNCATE)');
  }
  const unreadable = rows
    .filter((r) => r.secret && isSealed(r.secret) && openTotpSecret(key, r.id, r.secret) === null)
    .map((r) => r.username);
  return { sealed: clear.length, unreadable };
}

// The second factor of an account: a code from the app, or one of the recovery codes (used up).
// Returns how it was proven, null when it was not, 'unreadable' for an app's code nobody can check
// any more (key lost): recovery codes do not need the key.
export function checkSecondFactor(
  db: Db,
  key: Buffer,
  user: User,
  typed: string,
): 'totp' | 'recovery' | 'unreadable' | null {
  if (!user.totpSecret) return null;
  const secret = openTotpSecret(key, user.id, user.totpSecret);
  if (secret === null && isTotpCode(typed)) return 'unreadable';
  const step = secret === null ? null : verifyTotp(secret, typed, user.totpLastStep);
  if (step !== null) {
    db.update(users).set({ totpLastStep: step }).where(eq(users.id, user.id)).run();
    return 'totp';
  }
  const code = normalizeRecoveryCode(typed);
  if (code.length !== 10) return null;
  const used = db
    .delete(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, user.id), eq(recoveryCodes.codeHash, sha256(code))))
    .returning({ id: recoveryCodes.id })
    .get();
  return used ? 'recovery' : null;
}

// New recovery codes replace the old ones; shown once, only their hashes are kept
export function replaceRecoveryCodes(db: Db, userId: number) {
  const codes = newRecoveryCodes();
  db.transaction((tx) => {
    tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId)).run();
    tx.insert(recoveryCodes)
      .values(codes.map((code) => ({ userId, codeHash: sha256(normalizeRecoveryCode(code)) })))
      .run();
  });
  return codes;
}

export const recoveryCodesLeft = (db: Db, userId: number) =>
  db.select({ id: recoveryCodes.id }).from(recoveryCodes).where(eq(recoveryCodes.userId, userId)).all().length;

// Back to password only: secret, recovery codes and pending sign-ins go
export function removeTwoFactor(db: Db, userId: number) {
  db.transaction((tx) => {
    tx.update(users)
      .set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null })
      .where(eq(users.id, userId))
      .run();
    tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId)).run();
    tx.delete(loginChallenges).where(eq(loginChallenges.userId, userId)).run();
  });
}

// The right password of an account with two-factor: a challenge the browser sends back with the code
export function createChallenge(db: Db, userId: number) {
  db.delete(loginChallenges).where(lt(loginChallenges.expiresAt, new Date())).run();
  const token = newSecret();
  db.insert(loginChallenges)
    .values({ id: sha256(token), userId, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) })
    .run();
  return token;
}

export function findChallenge(db: Db, token: string) {
  const row = db
    .select()
    .from(loginChallenges)
    .where(eq(loginChallenges.id, sha256(token)))
    .get();
  if (!row) return null;
  if (row.expiresAt.getTime() <= Date.now()) {
    endChallenge(db, row.id);
    return null;
  }
  return row;
}

// A wrong code: the challenge goes after a few, the password must then be typed again
export function failChallenge(db: Db, row: typeof loginChallenges.$inferSelect) {
  if (row.attempts + 1 >= CHALLENGE_MAX_ATTEMPTS) endChallenge(db, row.id);
  else
    db.update(loginChallenges)
      .set({ attempts: row.attempts + 1 })
      .where(eq(loginChallenges.id, row.id))
      .run();
}

export const endChallenge = (db: Db, id: string) => db.delete(loginChallenges).where(eq(loginChallenges.id, id)).run();
