import type { AlignmentIssue, BanMechanism, FirewallAlignment } from '../shared/firewall.ts';
import type { FirewallDump } from './connectors/connector.ts';
import { type AuditedJail, parseIpsetSave, parseIptablesSave, parseNft } from './firewallAudit.ts';

// Read-only advice on the machine's firewall as a whole: one engine (nftables, or iptables-legacy,
// not both), one way to ban for every jail, the active manager (firewalld, ufw) used and not
// bypassed, no fail2ban chain or set left behind, Docker's published ports covered.

type Ipt = ReturnType<typeof parseIptablesSave>;
type Nft = NonNullable<ReturnType<typeof parseNft>>;

const BANNING = new Set<BanMechanism['kind']>(['iptables', 'ipset', 'nftables']);
const hasRules = (text: string) => /^-A\s/m.test(text);

function managersOf(ipt: Ipt | null, nft: Nft | null) {
  const chains = [...(ipt?.chains ?? [])];
  const managers: FirewallAlignment['managers'] = [];
  // firewalld keeps its own nftables table, or zone chains with the iptables backend
  const firewalld =
    [...(nft?.tables ?? [])].some((t) => t.endsWith(' firewalld')) ||
    chains.some((c) => c === 'INPUT_ZONES' || c.startsWith('IN_public'));
  if (firewalld) managers.push('firewalld');
  // Uninstalled, ufw leaves its chains behind, empty: at work, they hold rules
  if (ipt?.rules.some((r) => /^ufw6?-/.test(r.chain))) managers.push('ufw');
  return managers;
}

// Where fail2ban's chains and sets are, against what the jails use now
function leftovers(ipt: Ipt | null, ipsets: Map<string, Set<string>> | null, nft: Nft | null, jails: AuditedJail[]) {
  const used = new Set(jails.flatMap((j) => j.actions.flatMap((a) => (a.target ? [a.target] : []))));
  const found = [
    ...[...(ipt?.chains ?? [])].filter((c) => c.startsWith('f2b-')),
    ...[...(ipsets?.keys() ?? [])].filter((s) => s.startsWith('f2b-')),
    ...[...(nft?.sets.keys() ?? [])].filter((s) => / f2b-table addr6?-set-/.test(s)),
  ];
  // The IPv6 twins: f2b-sshd6 for f2b-sshd, addr6-set-sshd for addr-set-sshd
  const isUsed = (name: string) =>
    used.has(name) || used.has(name.replace(/6$/, '')) || used.has(name.replace(' addr6-set-', ' addr-set-'));
  return [...new Set(found)].filter((name) => !isUsed(name));
}

// A fail2ban rule on Docker's way in: DOCKER-USER or FORWARD in iptables, a forward or prerouting chain in nftables
function forwardCovered(ipt: Ipt | null, nft: Nft | null) {
  const f2b = (name?: string) => !!name && name.startsWith('f2b-');
  if (
    ipt?.rules.some((r) => (r.chain === 'DOCKER-USER' || r.chain === 'FORWARD') && (f2b(r.jump) || f2b(r.matchSet)))
  ) {
    return true;
  }
  return [...(nft?.dockerPath ?? [])].some((table) => (nft?.rules.get(table) ?? '').includes('"@addr-set-'));
}

type Add = (severity: AlignmentIssue['severity'], kind: AlignmentIssue['kind'], targets?: string[]) => void;

const jailsBy = (jails: AuditedJail[], test: (kind: BanMechanism['kind']) => boolean) =>
  jails.filter((j) => j.actions.some((a) => test(a.kind))).map((j) => j.jail);

// How the jails ban, against the manager in place and the engine available
function banIssues(add: Add, jails: AuditedJail[], managers: string[], hasNft: boolean) {
  const banning = [...new Set(jails.flatMap((j) => j.actions.map((a) => a.kind)))].filter((k) => BANNING.has(k));
  if (managers.length > 0) {
    const direct = jailsBy(jails, (k) => BANNING.has(k));
    if (direct.length > 0) add('critical', 'manager-bypassed', direct);
  } else if (hasNft && banning.some((k) => k !== 'nftables')) {
    add(
      'info',
      'prefer-nft',
      jailsBy(jails, (k) => k === 'iptables' || k === 'ipset'),
    );
  }
  if (banning.length > 1) add('warning', 'mixed', banning);
}

export function checkAlignment(dump: FirewallDump, jails: AuditedJail[]): FirewallAlignment {
  const ipt = dump.iptables === null ? null : parseIptablesSave(dump.iptables);
  const ipsets = dump.ipset === null ? null : parseIpsetSave(dump.ipset);
  const nft = dump.nft === null ? null : parseNft(dump.nft);
  const legacy = typeof dump.legacy === 'string' ? hasRules(dump.legacy) : null;
  const managers = managersOf(ipt, nft);
  const docker = !!ipt?.chains.has('DOCKER-USER') || !!ipt?.chains.has('DOCKER');
  const mechanisms = [...new Set(jails.flatMap((j) => j.actions.map((a) => a.kind)))];
  const issues: AlignmentIssue[] = [];
  const add: Add = (severity, kind, targets = []) => {
    issues.push({ severity, kind, targets });
  };

  if (!ipt && !nft) return { state: 'unknown', managers, docker, legacy, mechanisms, issues };

  const nftInUse = !!nft && [...nft.rules.values()].some((r) => r.length > 0);
  if (legacy && nftInUse) add('critical', 'legacy-mixed');
  if (managers.length > 1) add('critical', 'two-managers', managers);
  banIssues(add, jails, managers, !!nft);

  // Only when every jail's actions are known: fail2ban 1.1 lists none for a jail on the default
  // banaction, and its chains would then pass for leftovers
  const left = jails.every((j) => j.actions.length > 0) ? leftovers(ipt, ipsets, nft, jails) : [];
  if (left.length > 0) add('warning', 'leftover', left);
  if (docker && !forwardCovered(ipt, nft)) add('info', 'docker-forward');

  const state = issues.some((i) => i.severity !== 'info') ? 'issues' : 'aligned';
  return { state, managers, docker, legacy, mechanisms, issues };
}
