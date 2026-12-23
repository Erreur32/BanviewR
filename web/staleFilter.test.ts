import { describe, expect, it } from 'vitest';
import { staleCommands } from './staleFilter.ts';

describe('staleCommands', () => {
  it('gives one line per step', () => {
    const commands = staleCommands({ file: 'filter.d/sshd.conf', packaged: 'filter.d/sshd.conf.dpkg-dist' });
    expect(commands).toEqual({
      compare: 'diff -u /etc/fail2ban/filter.d/sshd.conf /etc/fail2ban/filter.d/sshd.conf.dpkg-dist',
      replace: 'sudo mv -b /etc/fail2ban/filter.d/sshd.conf.dpkg-dist /etc/fail2ban/filter.d/sshd.conf',
      reload: 'sudo fail2ban-client -t && sudo fail2ban-client reload',
      undo: 'sudo mv /etc/fail2ban/filter.d/sshd.conf~ /etc/fail2ban/filter.d/sshd.conf',
    });
  });

  it('gives nothing to paste for a name that could run something else', () => {
    for (const file of ['filter.d/a;reboot.conf', 'filter.d/$(id).conf', 'filter.d/a b.conf', '../x.conf']) {
      expect(staleCommands({ file, packaged: 'filter.d/x.conf.rpmnew' }), file).toBeNull();
    }
  });
});
