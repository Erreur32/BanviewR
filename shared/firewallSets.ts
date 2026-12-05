import { z } from 'zod';

// The address sets of an instance's machine, read-only: ipsets and nftables sets, whoever made them.

// Who made a set, from its name: a BanviewR list, a fail2ban jail, Docker, or someone else
export const firewallSetOwner = z.object({
  kind: z.enum(['banviewr', 'fail2ban', 'docker', 'other']),
  // The list or the jail, when known
  label: z.string().nullable(),
  blocklistId: z.number().nullable(),
});
export type FirewallSetOwner = z.infer<typeof firewallSetOwner>;

export const firewallSet = z.object({
  // "ipset:NAME" or "nft:FAMILY:TABLE:NAME", what the entries route takes
  id: z.string(),
  source: z.enum(['ipset', 'nft']),
  name: z.string(),
  // nftables only: "inet f2b-table"
  table: z.string().nullable(),
  // ipset hash:net, nft ipv4_addr...
  type: z.string(),
  family: z.enum(['ipv4', 'ipv6']).nullable(),
  entries: z.number(),
  // ipset: the iptables chains matching it; nftables: none, see hooked
  chains: z.array(z.string()),
  // A rule uses it: an unused set blocks nothing
  hooked: z.boolean(),
  // An iptables rule lets its addresses through (ACCEPT, RETURN): an allow list, never copied to a blocklist
  allows: z.boolean(),
  owner: firewallSetOwner,
});
export type FirewallSet = z.infer<typeof firewallSet>;

export const firewallSetsResult = z.object({
  // false: the tool is missing on that machine, or BanviewR may not run it (not root, no NET_ADMIN)
  readable: z.object({ ipset: z.boolean(), nftables: z.boolean(), iptables: z.boolean() }),
  sets: z.array(firewallSet),
});
export type FirewallSetsResult = z.infer<typeof firewallSetsResult>;

export const SET_ENTRIES_PAGE = 200;

// Copies a set made by another tool into the instance's own list; the set itself is left as it is
export const setCopyBody = z.object({ id: z.string().min(1).max(300) });

export const setEntriesQuery = z.object({
  // One set, or a list's IPv4 and IPv6 twins together
  ids: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : [v]))
    .pipe(z.array(z.string().min(1).max(300)).min(1).max(4)),
  // An address or network finds the entries covering it, anything else is searched as text
  q: z.string().trim().max(100).default(''),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(SET_ENTRIES_PAGE),
});
export type SetEntriesQuery = z.infer<typeof setEntriesQuery>;

export const setEntriesResult = z.object({
  // All entries of the sets found, then those matching q
  total: z.number(),
  matched: z.number(),
  entries: z.array(z.string()),
  // Ids asked for that the machine does not have (list off, set removed)
  missing: z.array(z.string()),
  readable: z.boolean(),
});
export type SetEntriesResult = z.infer<typeof setEntriesResult>;

// Only another tool's ipset, with entries, that no rule lets through: fail2ban's and Docker's sets
// change on their own, BanviewR's are already its lists, nftables verdicts are not read
export const canCopySet = (set: FirewallSet) =>
  set.source === 'ipset' && set.owner.kind === 'other' && !set.allows && set.entries > 0;
