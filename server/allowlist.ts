import type { AllowAlert, AllowCompare, AllowInfo } from '../shared/allowlist.ts';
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

export function isCloudflare(ip: string) {
  const range = ipRange(ip);
  return range !== null && CLOUDFLARE.some((r) => overlaps(r, range));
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
  const local = LOCAL.find(([, ranges]) => ranges.some((r) => within(range, r)));
  if (local) return { ...base, kind: local[0], provider: null, asn: null, org: null, country: null, wide: false };
  // The owner of its first address: a network's owner is that of its addresses
  const geo = locate(formatRange({ ...range, bits: MAX_BITS[range.version] }));
  const asn = geo?.asn ?? null;
  let provider = asn ? (PROVIDERS[asn] ?? null) : null;
  if (CLOUDFLARE.some((r) => overlaps(range, r))) provider = 'Cloudflare';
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

  const readIds = read.map((l) => l.hostId);
  const caller = ipRange(callerIp);
  const coveredOn = caller ? readIds.filter((id) => holds(id, caller)) : [];
  const notCoveredOn = readIds.filter((id) => !coveredOn.includes(id));
  const alerts = [
    ...youAlerts(callerIp, caller !== null && readIds.length > 0, coveredOn, notCoveredOn),
    ...entries.flatMap((e) => entryAlerts(e, readIds, holds)),
  ];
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

// The reader's own address: allowed nowhere, or on some instances only
function youAlerts(ip: string, known: boolean, coveredOn: number[], notCoveredOn: number[]): AllowAlert[] {
  if (!known) return [];
  if (coveredOn.length === 0) return [{ kind: 'youNowhere', entry: ip, hostIds: notCoveredOn }];
  return notCoveredOn.length > 0 ? [{ kind: 'youPartial', entry: ip, hostIds: notCoveredOn }] : [];
}

// One entry: a local network missing on some instances, a whole provider, a large public range
function entryAlerts(
  { entry, info, on }: AllowCompare['entries'][number],
  readIds: number[],
  holds: (hostId: number, range: IpRange) => boolean,
): AllowAlert[] {
  const alerts: AllowAlert[] = [];
  const range = ipRange(entry);
  if (range && ['private', 'cgnat', 'ula'].includes(info.kind)) {
    const missing = readIds.filter((id) => !holds(id, range));
    if (missing.length > 0) alerts.push({ kind: 'localPartial', entry, hostIds: missing });
  }
  const where = on.map((o) => o.hostId);
  if (info.provider) alerts.push({ kind: 'provider', entry, hostIds: where });
  else if (info.wide) alerts.push({ kind: 'wide', entry, hostIds: where });
  return alerts;
}
