import { describe, expect, it } from 'vitest';
import { agentCompose, agentInstallCommand, NO_RIGHTS } from './agentSetup.ts';

const ALL = { write: true, config: 'write', blocklists: true, logs: true } as const;
// The uncommented lines of a compose file, indentation dropped
const active = (yml: string) =>
  yml
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

describe('agentCompose', () => {
  it('fills the central address and the code, read-only by default', () => {
    const yml = agentCompose('https://bvr.lan.example', 'bvre_abc');
    expect(yml).toContain('CENTRAL_URL: https://bvr.lan.example');
    expect(yml).toContain('ENROLL_CODE: bvre_abc');
    expect(yml).not.toContain('example.org');
    expect(active(yml).filter((line) => line.startsWith('AGENT_'))).toEqual([]);
  });

  it('turns on every right ticked, with the volumes it needs', () => {
    const lines = active(agentCompose('https://c', 'bvre_abc', ALL));
    expect(lines).toEqual(
      expect.arrayContaining([
        'AGENT_WRITE: "true"',
        'AGENT_CONFIG: "true"',
        'AGENT_BLOCKLISTS: "true"',
        'AGENT_LOGS: "true"',
        '- /etc/fail2ban/jail.d:/etc/fail2ban/jail.d',
        '- /etc/fail2ban/filter.d:/etc/fail2ban/filter.d',
        '- /etc/fail2ban/fail2ban.d:/etc/fail2ban/fail2ban.d',
      ]),
    );
  });

  it('shows the files only with config read, without writable volumes', () => {
    const lines = active(agentCompose('https://c', 'bvre_abc', { ...NO_RIGHTS, config: 'read' }));
    expect(lines).toContain('AGENT_CONFIG: "read"');
    expect(lines.some((line) => line.includes('jail.d'))).toBe(false);
  });

  it('drops what the agent would refuse without AGENT_WRITE', () => {
    const lines = active(agentCompose('https://c', 'bvre_abc', { ...ALL, write: false }));
    expect(lines).toContain('AGENT_CONFIG: "read"');
    expect(lines.some((line) => line.startsWith('AGENT_BLOCKLISTS') || line.startsWith('AGENT_WRITE'))).toBe(false);
  });
});

describe('agentInstallCommand', () => {
  it('pins the version, the central address and the code', () => {
    const cmd = agentInstallCommand('https://bvr.lan.example', 'bvre_a-b_c', '0.38.0');
    expect(cmd).toContain('/releases/download/v0.38.0/install-agent.sh');
    expect(cmd).toMatch(/--version 0\.38\.0 --central 'https:\/\/bvr\.lan\.example' --code 'bvre_a-b_c'$/);
  });

  it('passes the rights ticked as options', () => {
    expect(agentInstallCommand('https://c', 'bvre_abc', '0.39.0', ALL)).toMatch(
      / --write --config write --blocklists --logs$/,
    );
    expect(agentInstallCommand('https://c', 'bvre_abc', '0.39.0', { ...NO_RIGHTS, config: 'read' })).toMatch(
      /'bvre_abc' --config read$/,
    );
  });

  it('lets nothing a shell would run out of the address field', () => {
    const hostile = ['https://x', "'", '; reboot #', '$', '(id)', '`id`'].join('');
    const options = agentInstallCommand(hostile, 'bvre_abc', '0.38.0').split('--central ')[1];
    expect(options).toBe("'https://xrebootidid' --code 'bvre_abc'");
  });
});
