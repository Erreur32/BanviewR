import { describe, expect, it } from 'vitest';
import {
  agentCompose,
  agentInstallCommand,
  agentUpdateCommand,
  buildCentralUrl,
  FULL_RIGHTS,
  NO_RIGHTS,
  presetOf,
  READ_ONLY_RIGHTS,
  sameMachine,
} from './agentSetup.ts';

const ALL = { write: true, config: 'write', blocklists: true, logs: true, autoUpdate: true } as const;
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
    expect(active(yml)).not.toContain('- /usr:/host/usr:ro');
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
        '- /usr:/host/usr:ro',
      ]),
    );
  });

  it('shows the files only with config read, without writable volumes', () => {
    const lines = active(agentCompose('https://c', 'bvre_abc', { ...NO_RIGHTS, config: 'read' }));
    expect(lines).toContain('AGENT_CONFIG: "read"');
    expect(lines.some((line) => line.includes('jail.d'))).toBe(false);
    // The Library's machine profile still reads the host's programs
    expect(lines).toContain('- /usr:/host/usr:ro');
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
      / --write --config write --blocklists --logs --auto-update$/,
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

describe('sameMachine', () => {
  const instances = [{ name: 'Myoueb' }, { name: 'Monitor' }, { name: 'vm' }];

  it('finds the instance a new agent most likely replaces', () => {
    expect(sameMachine('Myoueb_agent', instances)).toEqual([{ name: 'Myoueb' }]);
    expect(sameMachine('myoueb bin', instances)).toEqual([{ name: 'Myoueb' }]);
    expect(sameMachine('MONITOR-docker', instances)).toEqual([{ name: 'Monitor' }]);
  });

  it('stays quiet for another machine or a name too short to tell', () => {
    expect(sameMachine('tower', instances)).toEqual([]);
    expect(sameMachine('vm', instances)).toEqual([]);
    expect(sameMachine('agent', instances)).toEqual([]);
  });
});

describe('agentUpdateCommand', () => {
  it('upgrades a binary to this version, a container by pulling its image', () => {
    expect(agentUpdateCommand('binary', '0.41.0')).toBe(
      'curl -fsSL https://github.com/Erreur32/BanviewR/releases/download/v0.41.0/install-agent.sh | sh -s -- --version 0.41.0 --upgrade',
    );
    expect(agentUpdateCommand('container', '0.41.0')).toBe('docker compose pull && docker compose up -d');
  });
});

describe('presetOf', () => {
  it('names the usual choices, auto-update left aside on Docker', () => {
    expect(presetOf(READ_ONLY_RIGHTS, 'binary')).toBe('readOnly');
    expect(presetOf(FULL_RIGHTS, 'binary')).toBe('full');
    expect(presetOf({ ...FULL_RIGHTS, autoUpdate: false }, 'binary')).toBe('custom');
    expect(presetOf({ ...FULL_RIGHTS, autoUpdate: false }, 'docker')).toBe('full');
    expect(presetOf(NO_RIGHTS, 'binary')).toBe('custom');
    // Read only shows the files: the Library and the Config page see the machine
    expect(agentCompose('https://c', 'bvre_abc', READ_ONLY_RIGHTS)).toContain('\n      AGENT_CONFIG: "read"');
  });
});

describe('central address', () => {
  it('builds an IP address in plain http and allows it on the agent', () => {
    expect(buildCentralUrl({ way: 'ip', domainUrl: '', ip: '203.0.113.7', port: '3025' })).toBe(
      'http://203.0.113.7:3025',
    );
    expect(buildCentralUrl({ way: 'ip', domainUrl: '', ip: '2001:db8::1', port: '3025' })).toBe(
      'http://[2001:db8::1]:3025',
    );
    expect(buildCentralUrl({ way: 'domain', domainUrl: ' https://bvr.example.org ', ip: '', port: '' })).toBe(
      'https://bvr.example.org',
    );
    const plain = agentCompose('http://203.0.113.7:3025', 'bvre_abc', READ_ONLY_RIGHTS);
    expect(plain).toContain('\n      AGENT_ALLOW_INSECURE: "true"');
    expect(agentCompose('https://bvr.example.org', 'bvre_abc')).toContain('# AGENT_ALLOW_INSECURE: "true"');
    expect(agentInstallCommand('http://203.0.113.7:3025', 'bvre_abc', '0.48.2')).toContain(
      "--central 'http://203.0.113.7:3025' --code 'bvre_abc' --insecure",
    );
    expect(agentInstallCommand('https://bvr.example.org', 'bvre_abc', '0.48.2')).not.toContain('--insecure');
  });
});

describe('central by IP in pinned https', () => {
  it('gives the agent the fingerprint and keeps https checks on', () => {
    const fp = Array(32).fill('AB').join(':');
    const url = buildCentralUrl({ way: 'ipTls', domainUrl: '', ip: '203.0.113.7', port: '3026' });
    expect(url).toBe('https://203.0.113.7:3026');
    const yml = agentCompose(url, 'bvre_abc', READ_ONLY_RIGHTS, fp);
    expect(yml).toContain(`\n      CENTRAL_FINGERPRINT: "${fp}"`);
    expect(yml).toContain('# AGENT_ALLOW_INSECURE: "true"');
    expect(agentInstallCommand(url, 'bvre_abc', '0.48.2', READ_ONLY_RIGHTS, fp)).toContain(`--fingerprint ${fp}`);
  });
});
