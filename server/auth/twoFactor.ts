import { and, eq, lt } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { loginChallenges, recoveryCodes, users } from '../db/schema.ts';
import { newSecret, sha256 } from './crypto.ts';
import { newRecoveryCodes, normalizeRecoveryCode, verifyTotp } from './totp.ts';

type User = typeof users.$inferSelect;

// Time to type the code after the password, and wrong codes allowed on one challenge
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const CHALLENGE_MAX_ATTEMPTS = 5;

export const hasTwoFactor = (user: User) => user.totpEnabledAt !== null && user.totpSecret !== null;

// The second factor of an account: a code from the app, or one of the recovery codes (used up).
// Returns how it was proven, null when it was not.
export function checkSecondFactor(db: Db, user: User, typed: string): 'totp' | 'recovery' | null {
  if (!user.totpSecret) return null;
  const step = verifyTotp(user.totpSecret, typed, user.totpLastStep);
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
