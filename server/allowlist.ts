import type { AllowAlert, AllowCompare, AllowInfo, AllowYou } from '../shared/allowlist.ts';
import type { IgnoreOverview } from '../shared/fail2ban.ts';
import type { Locate } from './geoip.ts';
import { formatRange, type IpRange, ipRange, MAX_BITS, overlaps } from './ipRange.ts';
import known from './knownRanges.json' with { type: 'json' };

const parse = (list: string[]) => list.map((text) => ipRange(text) as IpRange);
const within = (inner: IpRange, outer: IpRange) =>
  inner.version === outer.version && inner.first >= outer.first && inner.last <= outer.last;

// Networks that never reach the Internet, by kind, and Cloudflare's published ranges
// (cloudflare.com/ips), bundled: nothing is fetched. Its AS numbers below catch a range added since.
const LOCAL_KINDS = ['loopback', 'private', 'linkLocal', 'cgnat', 'ula'] as const;
const LOCAL = LOCAL_KINDS.map((kind) => [kind, parse(known[kind])] as const);
const CLOUDFLARE = parse(known.cloudflare);
const localKind = (range: IpRange) => LOCAL.find(([, ranges]) => ranges.some((r) => within(range, r)))?.[0];

// What Cloudflare gives as the client when a program hosted there (a Worker of somebody else's site)
// makes the request, inside its published ranges (developers.cloudflare.com/fundamentals/reference/
// http-headers): a client like any other, often a scanner, never a proxy with visitors behind it
const WORKERS = parse(known.cloudflareWorkers);
export function isCloudflareWorker(ip: string) {
  const range = ipRange(ip);
  return range !== null && WORKERS.some((r) => within(range, r));
}

// An address of its proxy: banning it cuts off visitors
export function isCloudflareProxy(ip: string) {
  const range = ipRange(ip);
  return range !== null && !isCloudflareWorker(ip) && CLOUDFLARE.some((r) => overlaps(r, range));
}

// Operators whose networks people allow by mistake, or on purpose (CDN, cloud, monitoring), by AS number
const PROVIDERS: Record<number, string> = {
  13335: 'Cloudflare',
  209242: 'Cloudflare',
  15169: 'Google',
  396982: 'Google Cloud',
  16509: 'Amazon AWS',
  14618: 'Amazon AWS',
  8075: 'Microsoft',
  16276: 'OVHcloud',
  24940: 'Hetzner',
  14061: 'DigitalOcean',
  63949: 'Akamai Linode',
  20940: 'Akamai',
  16625: 'Akamai',
  54113: 'Fastly',
  31898: 'Oracle Cloud',
  12876: 'Scaleway',
  32934: 'Meta',
};

// What an ignoreip entry is: local network, known operator, owner from the local GeoIP files
export function allowInfo(entry: string, locate: Locate): AllowInfo {
  const range = ipRange(entry);
  if (!range) {
    return { kind: 'dns', version: null, bits: null, provider: null, asn: null, org: null, country: null, wide: false };
  }
  const base = { version: range.version, bits: range.bits };
  const local = localKind(range);
  if (local) return { ...base, kind: local, provider: null, asn: null, org: null, country: null, wide: false };
  // The owner of its first address: a network's owner is that of its addresses
  const geo = locate(formatRange({ ...range, bits: MAX_BITS[range.version] }));
  const asn = geo?.asn ?? null;
  const wide = range.bits < (range.version === 4 ? 16 : 32);
  let provider = asn ? (PROVIDERS[asn] ?? null) : null;
  // Cloudflare's only when it lies inside one of its ranges. A range that merely holds one (0.0.0.0/0,
  // 104.0.0.0/8) allows far more than its proxies, and a very large one starting at an address of
  // Cloudflare's is not its own either: both keep the alert of a very large range
  if (CLOUDFLARE.some((r) => within(range, r))) provider = 'Cloudflare';
  else if (wide && provider === 'Cloudflare') provider = null;
  return { ...base, kind: 'public', provider, asn, org: geo?.org ?? null, country: geo?.country ?? null, wide };
}

export type HostAllowList = {
  hostId: number;
  name: string;
  overview: IgnoreOverview | null;
  error: string | null;
  // Where its agent connects from, null for an instance on this machine
  agentIp?: string | null;
};

export type AllowName = { entry: string; name: string; mine: boolean };
export type AllowNote = Pick<Entry, 'comment' | 'tags'>;
type Entry = AllowCompare['entries'][number];

// One form per address or network, whoever wrote it: fail2ban, a person, the names table
export const allowKey = (entry: string) => {
  const range = ipRange(entry);
  return range ? formatRange(range) : entry.toLowerCase();
};

const isPublic = (ip: string | null | undefined) => {
  const range = ip ? ipRange(ip) : null;
  return range !== null && !localKind(range);
};

// Every instance's allow list side by side, whether the reader is safe on each, and what to look at
export function compareAllowLists(
  lists: HostAllowList[],
  callerIp: string,
  locate: Locate,
  names: AllowName[] = [],
  notes: ReadonlyMap<string, AllowNote> = new Map(),
): AllowCompare {
  const read = lists.filter((l): l is HostAllowList & { overview: IgnoreOverview } => l.overview !== null);
  const named = new Map(names.map((n) => [n.entry, n]));
  const byEntry = new Map<string, Entry['on']>();
  for (const { hostId, overview } of read) {
    for (const { entry, jails } of overview.entries) {
      const on = byEntry.get(entry) ?? [];
      on.push({ hostId, jails, all: jails.length === overview.jails.length });
      byEntry.set(entry, on);
    }
  }
  const entries = [...byEntry]
    .map(([entry, on]) => {
      const key = allowKey(entry);
      const known = named.get(key);
      const { comment, tags } = notes.get(key) ?? { comment: '', tags: [] };
      const given = { name: known?.name ?? '', mine: known?.mine ?? false, comment, tags };
      return { entry, info: allowInfo(entry, locate), ...given, on };
    })
    .sort((a, b) => b.on.length - a.on.length || (a.entry < b.entry ? -1 : 1));

  const mine = names.filter((n) => n.mine).map((n) => n.entry);
  return {
    hosts: lists.map(({ hostId, name, overview, error }) => ({
      hostId,
      name,
      jails: overview?.jails.length ?? 0,
      error,
    })),
    entries,
    ip: callerIp,
    you: read.map((l) => youOn(l, callerIp, mine, entries)),
    alerts: entries.flatMap(entryAlerts),
  };
}

// A machine outside the local network sees the reader's public address, one inside sees the address
// BanviewR sees. The public one is shown there too: it matters for sites reached through the Internet.
function youOn(
  { hostId, overview, agentIp }: HostAllowList & { overview: IgnoreOverview },
  callerIp: string,
  mine: string[],
  entries: Entry[],
): AllowYou {
  const remote = !isPublic(callerIp) && isPublic(agentIp);
  // Every jail leaves it alone, through one entry or several
  const allowed = (address: string) => {
    const range = ipRange(address);
    if (!range || overview.jails.length === 0) return false;
    const holding = overview.entries.filter((e) => {
      const r = ipRange(e.entry);
      return r !== null && within(range, r);
    });
    const covered = new Set(holding.flatMap((e) => e.jails));
    return overview.jails.every((jail) => covered.has(jail));
  };
  const addresses = [
    ...(remote ? [] : [{ address: callerIp, allowed: allowed(callerIp), needed: true }]),
    ...mine
      .filter((address) => address !== callerIp)
      .map((address) => ({ address, allowed: allowed(address), needed: remote })),
  ];
  const missing = addresses.find((a) => a.needed && !a.allowed);
  let state: AllowYou['state'] = missing ? 'exposed' : 'safe';
  if (!addresses.some((a) => a.needed)) state = 'unknown';
  return {
    hostId,
    remote,
    state,
    addresses,
    suggest: missing ? (localNetworkOf(missing.address, entries) ?? missing.address) : null,
  };
}

// The smallest local network another instance already allows around this address: the same choice
// made again, rather than one address that DHCP may change
function localNetworkOf(address: string, entries: Entry[]) {
  const range = ipRange(address);
  if (!range) return null;
  const around = entries.flatMap(({ entry, info }) => {
    const r = ipRange(entry);
    return r && info.kind !== 'public' && within(range, r) ? [{ entry, bits: r.bits }] : [];
  });
  around.sort((a, b) => b.bits - a.bits);
  return around[0]?.entry ?? null;
}

// Cloudflare's ranges are its proxies: banning one would cut off every visitor behind it, so they
// belong in an allow list. One address at an operator is a server somebody rents, not the operator.
function entryAlerts({ entry, info, on }: Entry): AllowAlert[] {
  const hostIds = on.map((o) => o.hostId);
  if (info.version === null || info.bits === null || info.provider === 'Cloudflare') return [];
  if (info.provider && info.bits < (info.version === 4 ? 32 : 64)) return [{ kind: 'provider', entry, hostIds }];
  return info.wide ? [{ kind: 'wide', entry, hostIds }] : [];
}
