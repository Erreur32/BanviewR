import { eq, or, sql } from 'drizzle-orm';
import { AppError } from '../appError.ts';
import type { Db } from '../db/index.ts';
import { loginAttempts } from '../db/schema.ts';
import { clientKey } from '../ipRange.ts';

const WINDOW_MS = 30 * 60 * 1000;
const LOCKOUT_MS = 15 * 60 * 1000;
// pair: one account from one address, the usual guessing. ip: one address over every account,
// higher for shared NAT. user: one account from everywhere, wide on purpose: a stranger's wrong
// passwords must not keep the owner out (5 from anywhere used to lock the account for everyone)
export const MAX_FAILURES = { pair: 5, ip: 20, user: 100 } as const;

export type AttemptKey = `user:${string}` | `pair:${string}` | `ip:${string}`;
// What an attempt counts on, each with the failures that lock it
export type Counter = [key: AttemptKey, max: number];

// ip is counted by clientKey: an IPv6 /64 is one client
export const pairKey = (username: string, ip: string): AttemptKey =>
  `pair:${username.toLowerCase()}@${ip && clientKey(ip)}`;
export const ipKey = (ip: string): AttemptKey => `ip:${clientKey(ip)}`;
export const userKey = (username: string): AttemptKey => `user:${username.toLowerCase()}`;

// Codes typed while signed in, counted apart: typing the right password must not reset them
// (# is not allowed in a username)
export const codeKey = (username: string, ip: string): AttemptKey =>
  `pair:${username.toLowerCase()}#code@${ip && clientKey(ip)}`;

function lockedUntil(db: Db, key: AttemptKey): Date | null {
  const row = db.select().from(loginAttempts).where(eq(loginAttempts.key, key)).get();
  return row?.lockedUntil && row.lockedUntil.getTime() > Date.now() ? row.lockedUntil : null;
}

function countFailure(db: Db, [key, max]: Counter) {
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

// Counts the attempt as failed BEFORE the password or code is checked: requests sent together cannot all
// pass while the first one is still being hashed. Locked already: nothing counted, returns until when.
export function beginAttempt(db: Db, counters: Counter[]): Date | null {
  return db.transaction(() => {
    const locked = counters.map(([key]) => lockedUntil(db, key)).find(Boolean);
    if (locked) return locked;
    for (const counter of counters) countFailure(db, counter);
    return null;
  });
}

// For someone signed in already, who proves who they are again
export function beginProof(db: Db, counters: Counter[]) {
  if (beginAttempt(db, counters)) throw new AppError('LOCKED', 'Too many failed attempts, retry later');
}

// The attempt was right after all: only its own count is given back, with the lock it may have set
export function refundAttempt(db: Db, counters: Counter[]) {
  for (const [key, max] of counters) {
    db.update(loginAttempts)
      .set({
        count: sql`max(0, ${loginAttempts.count} - 1)`,
        lockedUntil: sql`CASE WHEN ${loginAttempts.count} - 1 < ${max} THEN NULL ELSE ${loginAttempts.lockedUntil} END`,
      })
      .where(eq(loginAttempts.key, key))
      .run();
  }
}

export function clearFailures(db: Db, key: AttemptKey) {
  db.delete(loginAttempts).where(eq(loginAttempts.key, key)).run();
}

// Every count of an account, from any address (password reset from the command line)
export function clearAccountFailures(db: Db, username: string) {
  const startsWith = (prefix: string) => sql`substr(${loginAttempts.key}, 1, ${prefix.length}) = ${prefix}`;
  db.delete(loginAttempts)
    .where(
      or(
        eq(loginAttempts.key, userKey(username)),
        startsWith(pairKey(username, '')),
        startsWith(codeKey(username, '')),
      ),
    )
    .run();
}
