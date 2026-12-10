import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { actionOf, HOST_FILE, missingTools, toolsFor } from '../../shared/config.ts';
import {
  detectFirewallTools,
  hostFileContent,
  listActions,
  readBanactions,
  shadowConfig,
  toolsRoot,
} from './machineProfile.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'bvr-profile-'));

describe('firewall tools of an action', () => {
  it('reads them from fail2ban action names', () => {
    expect(toolsFor('iptables-ipset-proto6-allports')).toEqual(['iptables', 'ipset']);
    expect(toolsFor('iptables-multiport')).toEqual(['iptables']);
    expect(toolsFor('nftables-multiport')).toEqual(['nft']);
    expect(toolsFor('firewallcmd-ipset')).toEqual(['firewalld']);
    expect(toolsFor('ufw')).toEqual(['ufw']);
    expect(toolsFor('sendmail-whois')).toEqual([]);
    expect(actionOf('iptables-multiport[blocktype=DROP]')).toBe('iptables-multiport');
    expect(actionOf('%(banaction_allports)s')).toBeNull();
    expect(actionOf(null)).toBeNull();
    const tools = { iptables: true, ipset: false, nft: true, firewalld: false, ufw: false };
    expect(missingTools('iptables-ipset-proto6', tools)).toEqual(['ipset']);
    // Unknown programs: nothing said
    expect(missingTools('iptables-ipset-proto6', null)).toEqual([]);
  });
});

describe('machine profile', () => {
  it('finds the programs under a root, links included', async () => {
    const root = tmp();
    mkdirSync(join(root, 'usr/sbin'), { recursive: true });
    mkdirSync(join(root, 'usr/bin'), { recursive: true });
    writeFileSync(join(root, 'usr/sbin/nft'), '');
    // A link to a path that only exists on the host
    symlinkSync('/etc/alternatives/iptables', join(root, 'usr/sbin/iptables'));
    writeFileSync(join(root, 'usr/bin/firewall-cmd'), '');
    expect(await detectFirewallTools(root)).toEqual({
      iptables: true,
      ipset: false,
      nft: true,
      firewalld: true,
      ufw: false,
    });
    expect(await detectFirewallTools(null)).toBeNull();
  });

  it('looks on this machine unless a container sits next to a host fail2ban', () => {
    // No /host/usr on the test machine
    expect(toolsRoot(false, false)).toBe('');
    expect(toolsRoot(true, true)).toBe('');
    expect(toolsRoot(false, true)).toBeNull();
  });

  it('reads action.d names and the [DEFAULT] banactions in fail2ban order', async () => {
    const conf = tmp();
    mkdirSync(join(conf, 'action.d'));
    mkdirSync(join(conf, 'jail.d'));
    for (const f of ['iptables-multiport.conf', 'nftables-multiport.conf', 'nftables-multiport.local', 'x.txt']) {
      writeFileSync(join(conf, 'action.d', f), '');
    }
    expect(await listActions(conf)).toEqual(['iptables-multiport', 'nftables-multiport']);
    writeFileSync(
      join(conf, 'jail.conf'),
      '[DEFAULT]\nbanaction = iptables-multiport\nbanaction_allports = iptables-allports\n',
    );
    writeFileSync(join(conf, 'jail.local'), '[DEFAULT]\nbanaction = iptables-ipset-proto6\n');
    expect(readBanactions(conf)).toEqual({
      defaults: { banaction: 'iptables-ipset-proto6', banactionAllports: 'iptables-allports' },
      hostFile: null,
    });
    writeFileSync(join(conf, 'jail.d', HOST_FILE), hostFileContent('nftables-multiport', null));
    expect(readBanactions(conf)).toEqual({
      defaults: { banaction: 'nftables-multiport', banactionAllports: 'iptables-allports' },
      hostFile: { banaction: 'nftables-multiport', banactionAllports: null },
    });
  });

  it('dry-runs on links to the config, the real folder untouched', async () => {
    const conf = tmp();
    mkdirSync(join(conf, 'jail.d'));
    writeFileSync(join(conf, 'jail.conf'), '[DEFAULT]\n');
    writeFileSync(join(conf, 'jail.d', 'a.local'), 'old');
    writeFileSync(join(conf, 'jail.d', 'b.local'), 'b');
    const shadow = await shadowConfig(conf, 'jail.d', 'a.local', 'new');
    expect(readlinkSync(join(shadow.path, 'jail.conf'))).toBe(join(conf, 'jail.conf'));
    expect(readlinkSync(join(shadow.path, 'jail.d', 'b.local'))).toBe(join(conf, 'jail.d', 'b.local'));
    expect(readFileSync(join(shadow.path, 'jail.d', 'a.local'), 'utf8')).toBe('new');
    expect(readFileSync(join(conf, 'jail.d', 'a.local'), 'utf8')).toBe('old');
    await shadow.drop();
  });
});
