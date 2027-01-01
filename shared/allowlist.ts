import { z } from 'zod';
import { ipNoteFields, ipTag, noteEntry } from './ipNotes.ts';

// The allow lists (ignoreip) of every instance side by side: what each entry is, where it is set,
// whether the reader is safe from their own bans, and changes on several instances at once.

// What an entry is, read locally: no third party is asked
// - loopback, private (RFC 1918), linkLocal, cgnat (100.64.0.0/10, Tailscale), ula (fc00::/7): never on the Internet
// - public: an Internet address or network, with its owner from the local GeoIP files
// - dns: a host name, fail2ban resolves it; nothing known about it here
export const allowKind = z.enum(['loopback', 'private', 'linkLocal', 'cgnat', 'ula', 'public', 'dns']);
export type AllowKind = z.infer<typeof allowKind>;

export const allowInfo = z.object({
  kind: allowKind,
  // 4 or 6 and the prefix length: how many addresses it covers (null for a host name)
  version: z.union([z.literal(4), z.literal(6)]).nullable(),
  bits: z.number().int().nullable(),
  // A known network operator: from its published ranges (Cloudflare) or its AS number
  provider: z.string().nullable(),
  asn: z.number().nullable(),
  org: z.string().nullable(),
  country: z.string().nullable(),
  // A public network larger than a /16 (IPv4) or a /32 (IPv6): a lot of the Internet never banned
  wide: z.boolean(),
});
export type AllowInfo = z.infer<typeof allowInfo>;

export const allowAlert = z.object({
  // provider: a network of a known operator never banned (Cloudflare aside: its proxies must not be);
  // wide: a large public network
  kind: z.enum(['provider', 'wide']),
  entry: z.string(),
  // The instances holding it
  hostIds: z.array(z.number().int()),
});
export type AllowAlert = z.infer<typeof allowAlert>;

// Is the reader safe from their own bans on one instance?
export const allowYou = z.object({
  hostId: z.number().int(),
  // remote: its agent connects from the Internet, so it never sees the reader's local address
  remote: z.boolean(),
  // unknown: a remote machine, and no address marked as the reader's own public one
  state: z.enum(['safe', 'exposed', 'unknown']),
  // The addresses this machine can see the reader with, and whether all its jails leave them alone.
  // needed: counts for the state; a public address on a machine of the local network does not
  addresses: z.array(z.object({ address: z.string(), allowed: z.boolean(), needed: z.boolean() })),
  // What to allow to be safe there, null when nothing is missing
  suggest: z.string().nullable(),
});
export type AllowYou = z.infer<typeof allowYou>;

const nameText = z.string().trim().max(60);

export const allowCompare = z.object({
  hosts: z.array(
    z.object({
      hostId: z.number().int(),
      name: z.string(),
      jails: z.number().int(),
      // Why this instance could not be read (agent without AGENT_CONFIG, offline)
      error: z.string().nullable(),
    }),
  ),
  entries: z.array(
    z.object({
      entry: z.string(),
      info: allowInfo,
      // Given in BanviewR, '' when it has none; fail2ban knows nothing of it
      name: z.string(),
      // Marked as a public address of the people using this BanviewR
      mine: z.boolean(),
      // Written in BanviewR about this address (shared/ipNotes.ts)
      comment: z.string(),
      tags: z.array(ipTag),
      // Per instance holding it: the jails ignoring it, all of them when every running jail does
      on: z.array(z.object({ hostId: z.number().int(), jails: z.array(z.string()), all: z.boolean() })),
    }),
  ),
  ip: z.string(),
  you: z.array(allowYou),
  alerts: z.array(allowAlert),
});
export type AllowCompare = z.infer<typeof allowCompare>;

const hostIds = z.array(z.number().int().positive()).max(100).default([]);

// One entry named, allowed in every running jail of some instances, taken out of others
export const allowChange = z
  .object({
    // A host name already in a list can be named or removed, not added
    entry: noteEntry,
    name: nameText.default(''),
    mine: z.boolean().default(false),
    // Left out: its comment and tags stay as they are
    note: ipNoteFields.optional(),
    addTo: hostIds,
    removeFrom: hostIds,
  })
  .refine((c) => !c.addTo.some((id) => c.removeFrom.includes(id)), 'Added and removed on the same instance');
export type AllowChange = z.infer<typeof allowChange>;

export const allowChangeResult = z.object({
  results: z.array(
    z.object({
      hostId: z.number().int(),
      name: z.string(),
      // Jails changed, 0 when there was nothing to do
      jails: z.number().int(),
      // Kept across a fail2ban reload
      persisted: z.boolean(),
      error: z.string().nullable(),
    }),
  ),
});
export type AllowChangeResult = z.infer<typeof allowChangeResult>;
