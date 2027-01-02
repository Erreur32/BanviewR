import { describe, expect, it } from 'vitest';
import { datedAlerts, type FoundAlert } from './alertSince.ts';
import { openTestDb } from './test-utils.ts';

const alert: FoundAlert = { kind: 'jailsStopped', level: 'warn', hostId: 1, count: 1, names: ['sshd'], ips: [] };
const at = (minutes: number) => new Date(Date.UTC(2027, 0, 2, 10, minutes));
const all = () => true;

describe('since when a warning is there', () => {
  it('keeps its first date, through a short absence too, and starts again after a long one', () => {
    const db = openTestDb();
    const since = (found: FoundAlert[], minutes: number, covers = all as Parameters<typeof datedAlerts>[2]) =>
      datedAlerts(db, found, covers, at(minutes))[0]?.since;
    expect(since([alert], 0)).toBe(at(0).toISOString());
    expect(since([alert], 30)).toBe(at(0).toISOString());
    since([], 40);
    expect(since([alert], 50)).toBe(at(0).toISOString());
    // A read that does not look there (another instance, a token) says nothing about it
    since([], 60, () => false);
    expect(since([alert], 300)).toBe(at(0).toISOString());
    since([], 310);
    expect(since([alert], 400)).toBe(at(400).toISOString());
  });
});
