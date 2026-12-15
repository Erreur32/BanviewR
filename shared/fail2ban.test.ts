import { describe, expect, it } from 'vitest';
import { localConnector } from '../server/connectors/local.ts';
import { banEverywhereBody, jailName, newJailName } from './fail2ban.ts';

// fail2ban's `set` takes these before looking for a jail: "set logtarget banip 203.0.113.7" moves its log
const SETTINGS = [
  'loglevel',
  'logtarget',
  'syslogsocket',
  'allowipv6',
  'thread',
  'dbfile',
  'dbmaxmatches',
  'dbpurgeage',
];

describe('jail names', () => {
  it("refuses fail2ban's own settings and option-like names", () => {
    for (const name of [...SETTINGS, 'LogTarget', '--all', '-x', 'a b', '']) {
      expect(jailName.safeParse(name).success, name).toBe(false);
      expect(newJailName.safeParse(name).success, name).toBe(false);
    }
    for (const name of ['sshd', 'nginx-auth', 'recidive', 'thread-2']) {
      expect(jailName.safeParse(name).success, name).toBe(true);
    }
  });

  it('checks the jail of a ban on several instances', () => {
    const on = (jail: string) => banEverywhereBody.safeParse({ target: '203.0.113.7', on: [{ hostId: 1, jail }] });
    expect(on('sshd').success).toBe(true);
    for (const name of ['logtarget', '--all']) expect(on(name).success, name).toBe(false);
  });

  it('are checked again before any set command', async () => {
    // A client that would succeed whatever it is asked
    const host = localConnector({ socketPath: '/none', dbPath: '/none', confPath: '/none' }, 'true');
    await host.ban('sshd', '203.0.113.7');
    for (const name of SETTINGS) {
      await expect(host.ban(name, '203.0.113.7'), name).rejects.toThrow('Invalid jail name');
      await expect(host.unban(name, '203.0.113.7'), name).rejects.toThrow('Invalid jail name');
      await expect(host.unbanMany(name, ['203.0.113.7']), name).rejects.toThrow('Invalid jail name');
      await expect(host.setJailSettings(name, { maxretry: 3 }), name).rejects.toThrow('Invalid jail name');
    }
  });
});
