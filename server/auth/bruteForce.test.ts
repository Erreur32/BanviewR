import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/index.ts';
import { openTestDb } from '../test-utils.ts';
import { beginAttempt, type Counter, ipKey, MAX_FAILURES, pairKey, refundAttempt, userKey } from './bruteForce.ts';

let db: Db;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  db = openTestDb();
});
afterEach(() => {
  db.$client.close();
  vi.useRealTimers();
});

const MINUTE = 60_000;
const passed = (counter: Counter, tries: number) =>
  Array.from({ length: tries }, () => beginAttempt(db, [counter])).filter((locked) => locked === null).length;

describe('lockout counters', () => {
  it('lets 5 attempts through for an account from an address, 20 for an address, 100 for an account', () => {
    expect(passed([pairKey('admin', '192.0.2.1'), MAX_FAILURES.pair], 10)).toBe(5);
    expect(passed([ipKey('192.0.2.1'), MAX_FAILURES.ip], 30)).toBe(20);
    expect(passed([userKey('admin'), MAX_FAILURES.user], 110)).toBe(100);
  });

  it('counts over 30 minutes and locks for 15', () => {
    const counter: Counter = [pairKey('admin', '192.0.2.1'), MAX_FAILURES.pair];
    expect(passed(counter, 4)).toBe(4);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    expect(passed(counter, 6)).toBe(5);
    vi.setSystemTime(Date.now() + 14 * MINUTE);
    expect(passed(counter, 1)).toBe(0);
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    expect(passed(counter, 6)).toBe(5);
  });

  it('gives one attempt back, not the others', () => {
    const counter: Counter = [ipKey('192.0.2.1'), 3];
    expect(passed(counter, 3)).toBe(3);
    refundAttempt(db, [counter]);
    expect(passed(counter, 3)).toBe(1);
  });
});
