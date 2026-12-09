import { describe, expect, it } from 'vitest';
import { agentCompose, agentInstallCommand } from './agentSetup.ts';

describe('agentCompose', () => {
  it('fills the central address and the code', () => {
    const yml = agentCompose('https://bvr.lan.example', 'bvre_abc');
    expect(yml).toContain('CENTRAL_URL: https://bvr.lan.example');
    expect(yml).toContain('ENROLL_CODE: bvre_abc');
    expect(yml).not.toContain('example.org');
  });
});

describe('agentInstallCommand', () => {
  it('pins the version, the central address and the code', () => {
    const cmd = agentInstallCommand('https://bvr.lan.example', 'bvre_a-b_c', '0.38.0');
    expect(cmd).toContain('/releases/download/v0.38.0/install-agent.sh');
    expect(cmd).toContain("--version 0.38.0 --central 'https://bvr.lan.example' --code 'bvre_a-b_c'");
  });

  it('lets nothing a shell would run out of the address field', () => {
    const hostile = ['https://x', "'", '; reboot #', '$', '(id)', '`id`'].join('');
    const options = agentInstallCommand(hostile, 'bvre_abc', '0.38.0').split('--central ')[1];
    expect(options).toBe("'https://xrebootidid' --code 'bvre_abc'");
  });
});
