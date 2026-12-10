import { z } from 'zod';
import { allowInfo } from './allowlist.ts';
import { ipGeo } from './geoip.ts';
import { safeRangeId } from './safeRanges.ts';

// What BanviewR knows about an address on its own: local GeoIP files and known ranges, nothing asked outside
export const ipLocal = z.object({
  geo: ipGeo,
  safe: safeRangeId.nullable(),
  network: allowInfo,
});
export type IpLocal = z.infer<typeof ipLocal>;

// RDAP (the successor of whois), asked on click only: the address goes to rdap.org, then to its registry
export const ipWhois = z.object({
  // Host of the registry that answered (rdap.db.ripe.net, rdap.arin.net...)
  registry: z.string().nullable(),
  name: z.string().nullable(),
  handle: z.string().nullable(),
  range: z.string().nullable(),
  cidrs: z.array(z.string()),
  country: z.string().nullable(),
  type: z.string().nullable(),
  // Holder of the network (registrant), and where to report abuse
  holder: z.string().nullable(),
  abuse: z.array(z.string()),
  registered: z.string().nullable(),
  updated: z.string().nullable(),
  // Reverse DNS names, through the server's own resolver
  hostnames: z.array(z.string()),
});
export type IpWhois = z.infer<typeof ipWhois>;
