import { describe, expect, it } from 'vitest';
import { repeatOffence, stripPosition } from './ipHistory.ts';

const ban = (day: number, jail = 'sshd') => ({ bannedAt: new Date(Date.UTC(2026, 11, day)).toISOString(), jail });

describe('repeat offence', () => {
  it('counts the bans and the days between them', () => {
    expect(repeatOffence([ban(10), ban(1), ban(4)])).toMatchObject({ repeat: true, everyDays: 4.5 });
    expect(repeatOffence([ban(1), ban(2)])).toMatchObject({ repeat: false, everyDays: 1 });
    expect(repeatOffence([ban(1, 'recidive')])).toMatchObject({ repeat: true, everyDays: null });
  });

  it('places bans on the strip', () => {
    expect(stripPosition(5, 0, 10)).toBe(0.5);
    expect(stripPosition(10, 0, 10)).toBe(1);
    expect(stripPosition(3, 3, 3)).toBe(0.5);
  });
});
