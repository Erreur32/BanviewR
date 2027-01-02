import { z } from 'zod';

// How one action of a jail bans: an iptables chain, an ipset, an nftables set, or something else
export const banMechanism = z.object({
  action: z.string(),
  kind: z.enum(['iptables', 'ipset', 'nftables', 'other']),
  // Chain, ipset name, or "family table set" for nftables. null when it could not be resolved.
  target: z.string().nullable(),
});
export type BanMechanism = z.infer<typeof banMechanism>;

export const firewallIssue = z.object({
  severity: z.enum(['critical', 'warning']),
  kind: z.enum([
    // The jail has bans but its chain or set does not exist
    'target-missing',
    // The chain or set exists but no rule sends traffic through it
    'not-hooked',
    // Banned by fail2ban, absent from the firewall
    'ip-missing',
    // In the jail's chain or set, unknown to fail2ban
    'ip-orphan',
    // An ipset with entries that no rule uses
    'orphan-set',
    // A rule matching an ipset that does not exist
    'dangling-rule',
  ]),
  jail: z.string().nullable(),
  target: z.string().nullable(),
  ip: z.string().nullable(),
  // The command to run on the machine to set it right, or to look closer; null when none is safe
  fix: z.string().nullable(),
});
export type FirewallIssue = z.infer<typeof firewallIssue>;

// Whether the machine's firewall layers agree: one engine, one way to ban, no manager bypassed
export const alignmentKind = z.enum([
  // iptables-legacy rules next to nftables: two engines, a ban may not apply where expected
  'legacy-mixed',
  // firewalld and ufw both active
  'two-managers',
  // firewalld or ufw active, but jails write iptables, ipset or nftables directly
  'manager-bypassed',
  // Jails ban in different ways (iptables, ipset, nftables)
  'mixed',
  // fail2ban chains or sets that no jail uses any more
  'leftover',
  // nftables is there, jails still ban through iptables or ipset
  'prefer-nft',
  // Docker publishes ports, no fail2ban rule on the forward path
  'docker-forward',
]);
export type AlignmentKind = z.infer<typeof alignmentKind>;
export const alignmentIssue = z.object({
  severity: z.enum(['critical', 'warning', 'info']),
  kind: alignmentKind,
  // Jails, chains or sets concerned
  targets: z.array(z.string()),
});
export type AlignmentIssue = z.infer<typeof alignmentIssue>;
export const firewallAlignment = z.object({
  // aligned: no critical or warning issue (advice may remain); unknown: nothing could be read
  state: z.enum(['aligned', 'issues', 'unknown']),
  managers: z.array(z.enum(['firewalld', 'ufw'])),
  docker: z.boolean(),
  // iptables-legacy rules present; null when not known (agent before 0.51.0)
  legacy: z.boolean().nullable(),
  // How the jails ban
  mechanisms: z.array(z.enum(['iptables', 'ipset', 'nftables', 'other'])),
  issues: z.array(alignmentIssue),
});
export type FirewallAlignment = z.infer<typeof firewallAlignment>;

// The last alignment the hourly check (or a visit to the Firewall page) recorded for an instance
export const storedAlignment = z.object({
  state: z.enum(['aligned', 'issues']),
  // The critical and warning kinds found
  kinds: z.array(alignmentKind),
  checkedAt: z.string(),
});
export type StoredAlignment = z.infer<typeof storedAlignment>;

export const firewallAudit = z.object({
  // What BanviewR could read: false means missing tool or no permission (root, NET_ADMIN in Docker)
  readable: z.object({ iptables: z.boolean(), ipset: z.boolean(), nftables: z.boolean() }),
  jails: z.array(z.object({ jail: z.string(), banned: z.number(), actions: z.array(banMechanism) })),
  issues: z.array(firewallIssue),
  alignment: firewallAlignment,
});
export type FirewallAudit = z.infer<typeof firewallAudit>;

export const allFirewallResult = z.object({
  firewalls: z.array(
    z.object({
      hostId: z.number().int(),
      name: z.string(),
      checkedAt: z.string().nullable(),
      audit: firewallAudit.nullable(),
    }),
  ),
});

// Whether anything could be read: with nothing, the lack of issues proves nothing
export const firewallRead = ({ readable }: Pick<FirewallAudit, 'readable'>) => Object.values(readable).some(Boolean);

// Jails that ban through a tool BanviewR could not read: their bans were not checked
export const uncheckedJails = ({ readable, jails }: Pick<FirewallAudit, 'readable' | 'jails'>) =>
  jails.filter((j) => j.actions.some(({ kind }) => kind !== 'other' && !readable[kind])).map((j) => j.jail);
