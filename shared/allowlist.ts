import { z } from 'zod';

// The allow lists (ignoreip) of every instance side by side: what each entry is, where it is set,
// and what to look at. Read only; changes stay on each jail's page.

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
  // youNowhere: the reader's address is on no allow list; youPartial: on some instances only;
  // localPartial: a local network allowed on some instances only; provider: a whole provider never
  // banned (anything behind Cloudflare, say); wide: a large public network
  kind: z.enum(['youNowhere', 'youPartial', 'localPartial', 'provider', 'wide']),
  entry: z.string().nullable(),
  // The instances concerned: where it is missing (youPartial, localPartial) or set (provider, wide)
  hostIds: z.array(z.number().int()),
});
export type AllowAlert = z.infer<typeof allowAlert>;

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
      // Per instance holding it: the jails ignoring it, all of them when every running jail does
      on: z.array(z.object({ hostId: z.number().int(), jails: z.array(z.string()), all: z.boolean() })),
    }),
  ),
  you: z.object({
    ip: z.string(),
    coveredOn: z.array(z.number().int()),
    notCoveredOn: z.array(z.number().int()),
  }),
  alerts: z.array(allowAlert),
});
export type AllowCompare = z.infer<typeof allowCompare>;
