import { describe, expect, it } from 'vitest';
import { matchLabel, navGroups, navItems } from './nav.ts';

describe('menu search', () => {
  it('ignores case and accents', () => {
    expect(matchLabel('prefe', 'Préférences')).toBe(true);
    expect(matchLabel(' JOURNAL ', "Journal d'audit")).toBe(true);
    expect(matchLabel('jail', 'Statistiques')).toBe(false);
  });

  it('offers admin pages to admins only', () => {
    expect(navItems(true).map((i) => i.to)).toContain('/admin/users');
    expect(navItems(false).map((i) => i.to)).not.toContain('/admin/users');
    expect(navItems(false).map((i) => i.to)).not.toContain('/admin/notifications');
  });

  it('finds the pages that left the menu, for every role', () => {
    for (const isAdmin of [true, false]) {
      expect(navItems(isAdmin).map((i) => i.to)).toEqual(expect.arrayContaining(['/addresses', '/preferences']));
    }
  });
});

describe('menu groups', () => {
  it('hides the groups a role can open nothing in', () => {
    expect(navGroups(true).map((g) => g.id)).toEqual(['watch', 'ban', 'fail2ban', 'services', 'admin', 'help']);
    expect(navGroups(false).map((g) => g.id)).toEqual(['watch', 'ban', 'fail2ban', 'help']);
  });

  it('keeps the help for every role', () => {
    expect(
      navGroups(false)
        .at(-1)
        ?.items.map((i) => i.to),
    ).toEqual(['/help']);
  });
});
