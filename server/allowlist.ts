import type { AllowAlert, AllowCompare, AllowInfo, AllowKind } from '../shared/allowlist.ts';
import type { IgnoreOverview } from '../shared/fail2ban.ts';
import type { Locate } from './geoip.ts';
import { formatRange, type IpRange, ipRange, MAX_BITS, overlaps } from './ipRange.ts';

const parse = (list: string[]) => list.map((text) => ipRange(text) as IpRange);
const within = (inner: IpRange, outer: IpRange) =>
  inner.version === outer.version && inner.first >= outer.first && inner.last <= outer.last;

// Networks that never reach the Internet, by kind
const LOCAL: [Exclude<AllowKind, 'public' | 'dns'>, IpRange[]][] = [
  ['loopback', parse(['127.0.0.0/8', '::1'])],
  ['private', parse(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'])],
  ['linkLocal', parse(['169.254.0.0/16', 'fe80::/10'])],
  ['cgnat', parse(['100.64.0.0/10'])],
  ['ula', parse(['fc00::/7'])],
];

// Cloudflare's published ranges (cloudflare.com/ips), bundled: nothing is fetched. Its AS numbers
// below catch a range added since.
const CLOUDFLARE = parse([
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]);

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
  const local = LOCAL.find(([, ranges]) => ranges.some((r) => within(range, r)));
  if (local) return { ...base, kind: local[0], provider: null, asn: null, org: null, country: null, wide: false };
  // The owner of its first address: a network's owner is that of its addresses
  const geo = locate(formatRange({ ...range, bits: MAX_BITS[range.version] }));
  const asn = geo?.asn ?? null;
  const provider = CLOUDFLARE.some((r) => overlaps(range, r)) ? 'Cloudflare' : asn ? (PROVIDERS[asn] ?? null) : null;
  return {
    ...base,
    kind: 'public',
    provider,
    asn,
    org: geo?.org ?? null,
    country: geo?.country ?? null,
    wide: range.bits < (range.version === 4 ? 16 : 32),
  };
}

export type HostAllowList = {
  hostId: number;
  name: string;
  overview: IgnoreOverview | null;
  error: string | null;
};

// Every instance's allow list side by side, and what to look at
export function compareAllowLists(lists: HostAllowList[], callerIp: string, locate: Locate): AllowCompare {
  const read = lists.filter((l): l is HostAllowList & { overview: IgnoreOverview } => l.overview !== null);
  const byEntry = new Map<string, AllowCompare['entries'][number]['on']>();
  for (const { hostId, overview } of read) {
    for (const { entry, jails } of overview.entries) {
      const on = byEntry.get(entry) ?? [];
      on.push({ hostId, jails, all: jails.length === overview.jails.length });
      byEntry.set(entry, on);
    }
  }
  const entries = [...byEntry]
    .map(([entry, on]) => ({ entry, info: allowInfo(entry, locate), on }))
    .sort((a, b) => b.on.length - a.on.length || (a.entry < b.entry ? -1 : 1));

  // Whether an instance never bans this range: one of its entries holds it whole
  const ranges = new Map(read.map(({ hostId, overview }) => [hostId, overview.entries.map((e) => ipRange(e.entry))]));
  const holds = (hostId: number, range: IpRange) =>
    (ranges.get(hostId) ?? []).some((r) => r !== null && within(range, r));

  const alerts: AllowAlert[] = [];
  const caller = ipRange(callerIp);
  const coveredOn = caller ? read.filter((l) => holds(l.hostId, caller)).map((l) => l.hostId) : [];
  const notCoveredOn = read.map((l) => l.hostId).filter((id) => !coveredOn.includes(id));
  if (caller && read.length > 0) {
    if (coveredOn.length === 0) alerts.push({ kind: 'youNowhere', entry: callerIp, hostIds: notCoveredOn });
    else if (notCoveredOn.length > 0) alerts.push({ kind: 'youPartial', entry: callerIp, hostIds: notCoveredOn });
  }
  for (const { entry, info, on } of entries) {
    const range = ipRange(entry);
    const where = on.map((o) => o.hostId);
    if (range && ['private', 'cgnat', 'ula'].includes(info.kind)) {
      const missing = read.map((l) => l.hostId).filter((id) => !holds(id, range));
      if (missing.length > 0) alerts.push({ kind: 'localPartial', entry, hostIds: missing });
    }
    if (info.provider) alerts.push({ kind: 'provider', entry, hostIds: where });
    else if (info.wide) alerts.push({ kind: 'wide', entry, hostIds: where });
  }
  return {
    hosts: lists.map(({ hostId, name, overview, error }) => ({
      hostId,
      name,
      jails: overview?.jails.length ?? 0,
      error,
    })),
    entries,
    you: { ip: callerIp, coveredOn, notCoveredOn },
    alerts,
  };
}
