import { describe, expect, it } from 'vitest';
import { fillCommand, HELP_GROUPS } from './helpCommands.ts';
import en from './locales/en.json';

describe('help commands', () => {
  it('puts the jail and the address in the command', () => {
    const code = 'fail2ban-client set <jail> unbanip <ip>';
    expect(fillCommand(code, 'nginx-4xx', '2001:db8::1')).toBe('fail2ban-client set nginx-4xx unbanip 2001:db8::1');
    expect(fillCommand(code, '', '')).toBe(code);
  });

  it('never lets shell text in: the command is pasted as root', () => {
    for (const bad of ['a;reboot', '$(id)', '-x', "a'b", 'a b']) {
      expect(fillCommand('<jail> <ip>', bad, bad)).toBe('<jail> <ip>');
    }
  });

  it('explains every command', () => {
    const ids = Object.values(HELP_GROUPS).flatMap((group) => group.map((c) => c.id as string));
    expect(Object.keys(en.help.cmd).sort()).toEqual(ids.sort());
    expect(Object.keys(en.help.groups).sort()).toEqual(Object.keys(HELP_GROUPS).sort());
  });
});
