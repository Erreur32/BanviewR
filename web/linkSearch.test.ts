import { describe, expect, it } from 'vitest';
import { jailTarget } from './hosts.ts';
import { addressesSearch, tabRedirect } from './linkSearch.ts';

describe('link search params', () => {
  it('keeps the known values, and drops the rest', () => {
    expect(addressesSearch({ period: 'day', level: 'serious', x: 1 })).toEqual({ period: 'day', level: 'serious' });
    expect(addressesSearch({ period: 'year', level: 3 })).toEqual({});
  });
});

describe('the tab at the end of an address', () => {
  it('stays when the page has it, and goes when it does not', () => {
    expect(tabRedirect('/allowlist', 'public', undefined)).toBeUndefined();
    expect(tabRedirect('/allowlist', undefined, undefined)).toBeUndefined();
    expect(tabRedirect('/jails', 'public', undefined)).toEqual({ tab: undefined });
  });
  it('replaces the old ?tab=', () => {
    expect(tabRedirect('/stats', undefined, 'addresses')).toEqual({ tab: 'addresses' });
    // Its allow list tab is gone: an old link opens the jails
    expect(tabRedirect('/jails', undefined, 'ignore')).toBeUndefined();
    expect(tabRedirect('/jails', 'bans', 'jails')).toBeUndefined();
  });
});

describe('jailTarget', () => {
  const hosts = [
    { id: 1, name: 'web' },
    { id: 5, name: 'web/eu' },
  ];
  it('finds the instance of a jail named as in the global view', () => {
    expect(jailTarget('web/sshd', 0, hosts)).toEqual({ hostId: 1, jail: 'sshd' });
    expect(jailTarget('web/eu/sshd', 0, hosts)).toEqual({ hostId: 5, jail: 'sshd' });
  });
  it('stays on the instance shown otherwise, and gives nothing for an instance gone', () => {
    expect(jailTarget('sshd', 5, hosts)).toEqual({ hostId: 5, jail: 'sshd' });
    expect(jailTarget('old/sshd', 0, hosts)).toBeNull();
  });
});
