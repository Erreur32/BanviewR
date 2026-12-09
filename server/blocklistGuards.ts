import { readFileSync } from 'node:fs';
import type { EntryProblem } from '../shared/blocklists.ts';
import { formatRange, type IpRange, ipRange, overlaps } from './ipRange.ts';

// What a blocklist entry is checked against, on the central and again on each agent. No database
// and no web server in here: the agent binary carries this file.

// Local, private and link-local ranges: an agent misled by some text could cut the LAN off
export const PRIVATE_RANGES = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '::/127',
  'fc00::/7',
  'fe80::/10',
];

// A network wider than this in a list is a mistake, or a trap: a /8 of IPv4, a /20 of IPv6
const MIN_PREFIX = { 4: 8, 6: 20 } as const;

// What no list may hold: the LAN, the machine itself, signed-in users and the person adding
// The machine's DNS servers: a list blocking one outbound would cut name resolution, and the
// downloads of the lists with it. Read once; the container sees the host's file in host mode.
let resolvers: string[] | null = null;
export function readResolvers(file = '/etc/resolv.conf') {
  try {
    resolvers = readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter(([word, address]) => word === 'nameserver' && address)
      .map(([, address]) => address as string);
  } catch {
    resolvers = [];
  }
  return resolvers;
}
const dnsResolvers = () => resolvers ?? readResolvers();

export const guardedRanges = (protectedIps: string[]) =>
  [...PRIVATE_RANGES, ...dnsResolvers(), ...protectedIps].map(ipRange).filter((r) => r !== null);

// The entry as the firewall writes it (network address, no /32 or /128), or why it cannot go in
export function checkEntry(text: string, guarded: IpRange[]): { entry: string } | { problem: EntryProblem } {
  const range = text.length <= 64 ? ipRange(text) : null;
  if (!range) return { problem: 'invalid' };
  if (range.bits < MIN_PREFIX[range.version]) return { problem: 'tooWide' };
  if (guarded.some((g) => overlaps(g, range))) return { problem: 'protected' };
  return { entry: formatRange(range) };
}
