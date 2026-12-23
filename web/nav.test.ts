import { describe, expect, it } from 'vitest';
import { matchLabel, NAV_GROUPS, navItems } from './nav.ts';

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

  it('keeps the preferences for every role, in the administration group', () => {
    expect(navItems(false).map((i) => i.to)).toContain('/preferences');
    const admin = NAV_GROUPS.find((group) => group.id === 'admin');
    expect(admin?.items.at(-1)?.to).toBe('/preferences');
  });

  it('ends with the help, for every role', () => {
    expect(NAV_GROUPS.at(-1)?.id).toBe('help');
    expect(navItems(false).at(-1)?.to).toBe('/help');
  });
});
