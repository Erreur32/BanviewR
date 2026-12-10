import { eq, or, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { loginAttempts } from '../db/schema.ts';

const WINDOW_MS = 30 * 60 * 1000;
const LOCKOUT_MS = 15 * 60 * 1000;
// pair: one account from one address, the usual guessing. ip: one address over every account,
// higher for shared NAT. user: one account from everywhere, wide on purpose: a stranger's wrong
// passwords must not keep the owner out (5 from anywhere used to lock the account for everyone)
export const MAX_FAILURES = { pair: 5, ip: 20, user: 100 } as const;

export type AttemptKey = `user:${string}` | `pair:${string}` | `ip:${string}`;

export const pairKey = (username: string, ip: string): AttemptKey => `pair:${username.toLowerCase()}@${ip}`;
export const userKey = (username: string): AttemptKey => `user:${username.toLowerCase()}`;

export function lockedUntil(db: Db, key: AttemptKey): Date | null {
  const row = db.select().from(loginAttempts).where(eq(loginAttempts.key, key)).get();
  return row?.lockedUntil && row.lockedUntil.getTime() > Date.now() ? row.lockedUntil : null;
}

export function recordFailure(db: Db, key: AttemptKey, max: number) {
  const now = new Date();
  const row = db.select().from(loginAttempts).where(eq(loginAttempts.key, key)).get();
  // A new window starts when the previous one is over or its lockout has expired
  const fresh = !row || now.getTime() - row.firstAt.getTime() > WINDOW_MS || row.lockedUntil !== null;
  const count = fresh ? 1 : row.count + 1;
  const values = {
    count,
    firstAt: fresh ? now : row.firstAt,
    lockedUntil: count >= max ? new Date(now.getTime() + LOCKOUT_MS) : null,
  };
  db.insert(loginAttempts)
    .values({ key, ...values })
    .onConflictDoUpdate({ target: loginAttempts.key, set: values })
    .run();
}

export function clearFailures(db: Db, key: AttemptKey) {
  db.delete(loginAttempts).where(eq(loginAttempts.key, key)).run();
}

// Every count of an account, from any address (password reset from the command line)
export function clearAccountFailures(db: Db, username: string) {
  const prefix = `pair:${username.toLowerCase()}@`;
  db.delete(loginAttempts)
    .where(
      or(eq(loginAttempts.key, userKey(username)), sql`substr(${loginAttempts.key}, 1, ${prefix.length}) = ${prefix}`),
    )
    .run();
}
