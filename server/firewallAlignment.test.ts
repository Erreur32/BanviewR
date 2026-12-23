import { describe, expect, it } from 'vitest';
import type { BanMechanism } from '../shared/firewall.ts';
import type { FirewallDump } from './connectors/connector.ts';
import { checkAlignment } from './firewallAlignment.ts';
import type { AuditedJail } from './firewallAudit.ts';

const nftRuleset = (items: object[]) => JSON.stringify({ nftables: items });
const F2B_NFT = nftRuleset([
  { table: { family: 'inet', name: 'f2b-table' } },
  { chain: { family: 'inet', table: 'f2b-table', name: 'f2b-chain', hook: 'input' } },
  { set: { family: 'inet', table: 'f2b-table', name: 'addr-set-sshd', type: 'ipv4_addr' } },
  { rule: { family: 'inet', table: 'f2b-table', expr: [{ match: { right: '@addr-set-sshd' } }] } },
]);
const nftJail = (jail: string): AuditedJail => ({
  jail,
  bannedIps: [],
  actions: [{ action: 'nftables-multiport', kind: 'nftables', target: `inet f2b-table addr-set-${jail}` }],
});
const jail = (name: string, kind: BanMechanism['kind'], target: string | null): AuditedJail => ({
  jail: name,
  bannedIps: [],
  actions: [{ action: kind, kind, target }],
});
const dump = (d: Partial<FirewallDump>): FirewallDump => ({ iptables: '', ipset: '', nft: F2B_NFT, legacy: '', ...d });
const kinds = (d: FirewallDump, jails: AuditedJail[]) => checkAlignment(d, jails).issues.map((i) => i.kind);

describe('firewall alignment', () => {
  it('is aligned with nftables alone, one way to ban', () => {
    const result = checkAlignment(dump({}), [nftJail('sshd')]);
    expect(result).toMatchObject({ state: 'aligned', managers: [], docker: false, legacy: false, issues: [] });
  });

  it('flags iptables-legacy rules next to nftables', () => {
    const legacy = '*filter\n:INPUT ACCEPT [0:0]\n-A INPUT -s 198.51.100.1 -j DROP\nCOMMIT';
    const result = checkAlignment(dump({ legacy }), [nftJail('sshd')]);
    expect(result.state).toBe('issues');
    expect(result.issues[0]).toMatchObject({ severity: 'critical', kind: 'legacy-mixed' });
    // An agent before 0.51.0 does not say: unknown, no issue
    expect(checkAlignment(dump({ legacy: undefined }), [nftJail('sshd')]).legacy).toBeNull();
  });

  it('does not take the empty chains of an uninstalled ufw for a manager', () => {
    // Seen on a real machine: INPUT still jumps to them, nothing is inside
    const left = '*filter\n:ufw6-before-input - [0:0]\n-A INPUT -j ufw6-before-input\nCOMMIT';
    expect(checkAlignment(dump({ iptables: left }), [nftJail('sshd')])).toMatchObject({
      state: 'aligned',
      managers: [],
    });
  });

  it('knows bans made before routing also cover the ports Docker publishes', () => {
    const iptables = '*filter\n:DOCKER-USER - [0:0]\nCOMMIT';
    expect(kinds(dump({ iptables }), [nftJail('sshd')])).toEqual(['docker-forward']);
    const nft = F2B_NFT.replace('"hook":"input"', '"hook":"prerouting"');
    expect(kinds(dump({ iptables, nft }), [nftJail('sshd')])).toEqual([]);
  });

  it('flags a manager bypassed, and two managers', () => {
    const ufw =
      '*filter\n:ufw-before-input - [0:0]\n:f2b-sshd - [0:0]\n-A ufw-before-input -i lo -j ACCEPT\n-A INPUT -j f2b-sshd\nCOMMIT';
    const ipt = [jail('sshd', 'iptables', 'f2b-sshd')];
    expect(kinds(dump({ iptables: ufw, nft: null }), ipt)).toEqual(['manager-bypassed']);
    // Through ufw's own action: fine
    const ufwOnly = '*filter\n:ufw-before-input - [0:0]\n-A ufw-before-input -i lo -j ACCEPT\nCOMMIT';
    expect(kinds(dump({ iptables: ufwOnly, nft: null }), [jail('sshd', 'other', null)])).toEqual([]);
    const both = dump({ iptables: ufwOnly, nft: nftRuleset([{ table: { family: 'inet', name: 'firewalld' } }]) });
    expect(checkAlignment(both, [jail('sshd', 'other', null)]).managers).toEqual(['firewalld', 'ufw']);
    expect(kinds(both, [jail('sshd', 'other', null)])).toEqual(['two-managers']);
  });

  it('advises nftables, flags mixed ways to ban and leftovers', () => {
    const ipt = '*filter\n:f2b-sshd - [0:0]\n:f2b-old - [0:0]\n-A INPUT -j f2b-sshd\nCOMMIT';
    const nft = nftRuleset([{ table: { family: 'inet', name: 'filter' } }]);
    const result = checkAlignment(dump({ iptables: ipt, ipset: 'create f2b-nginx hash:ip\n', nft }), [
      jail('sshd', 'iptables', 'f2b-sshd'),
      jail('nginx', 'ipset', 'f2b-nginx'),
    ]);
    expect(result.issues).toEqual([
      { severity: 'info', kind: 'prefer-nft', targets: ['sshd', 'nginx'] },
      { severity: 'warning', kind: 'mixed', targets: ['iptables', 'ipset'] },
      { severity: 'warning', kind: 'leftover', targets: ['f2b-old'] },
    ]);
    // A jail whose actions fail2ban does not list: its chains would pass for leftovers, no check
    const unknown = { jail: 'recidive', bannedIps: [], actions: [] };
    expect(kinds(dump({ iptables: ipt }), [jail('sshd', 'iptables', 'f2b-sshd'), unknown])).not.toContain('leftover');
  });

  it("reminds that Docker's published ports go through forward", () => {
    const docker = '*filter\n:DOCKER - [0:0]\n:DOCKER-USER - [0:0]\nCOMMIT';
    expect(checkAlignment(dump({ iptables: docker }), [nftJail('sshd')])).toMatchObject({
      state: 'aligned',
      docker: true,
      issues: [{ severity: 'info', kind: 'docker-forward', targets: [] }],
    });
    const covered = `${docker.replace('COMMIT', '')}-A DOCKER-USER -j f2b-nginx\nCOMMIT`;
    expect(kinds(dump({ iptables: covered }), [nftJail('sshd')])).toEqual([]);
  });

  it('says unknown when nothing could be read', () => {
    expect(checkAlignment(dump({ iptables: null, nft: null }), []).state).toBe('unknown');
  });
});
