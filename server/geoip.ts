import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { type AsnResponse, type CityResponse, Reader } from 'mmdb-lib';
import type { CountryCount, GeoDbStatus, IpGeo, OrgCount, PlaceCount } from '../shared/geoip.ts';
import { AppError } from './errors.ts';
import { safeRangeOf } from './safeRanges.ts';

const KINDS = ['country', 'asn', 'city'] as const;
type Kind = (typeof KINDS)[number];
// The two every server should have; city is downloaded only when an admin asks for it
const BASE: Kind[] = ['country', 'asn'];
type Slot = { reader: Reader<CityResponse & AsnResponse> | null; mtimeMs: number; error: string | null };

// A file dropped or downloaded is picked up without a restart, by the stdio MCP process too
const RECHECK_MS = 60_000;
const DBIP_URL = 'https://download.db-ip.com/free';
const DOWNLOAD_TIMEOUT_MS = 120_000;
// The country and ASN Lite files weigh about 5 MB packed and 10 MB unpacked; the city one about
// 60 MB packed and 130 MB unpacked
const LIMITS: Record<Kind, { packed: number; unpacked: number }> = {
  country: { packed: 50 * 1024 * 1024, unpacked: 200 * 1024 * 1024 },
  asn: { packed: 50 * 1024 * 1024, unpacked: 200 * 1024 * 1024 },
  city: { packed: 250 * 1024 * 1024, unpacked: 700 * 1024 * 1024 },
};
// About 1 km: enough for a map, not a street
const round2 = (n: number) => Math.round(n * 100) / 100;

export type Locate = (ip: string) => IpGeo;
export const noGeo: Locate = () => null;
// One lookup per address for a whole computation that groups the same addresses several ways
export function memoized(locate: Locate): Locate {
  const seen = new Map<string, IpGeo>();
  return (ip) => {
    if (!seen.has(ip)) seen.set(ip, locate(ip));
    return seen.get(ip) ?? null;
  };
}
// Country and operator of each address of some log lines, those the local files know
export function geoOfLines(locate: Locate, lines: { ip: string | null }[]) {
  const ips = new Set(lines.flatMap((l) => (l.ip ? [l.ip] : [])));
  return Object.fromEntries(
    [...ips].flatMap((ip) => {
      const found = locate(ip);
      return found ? [[ip, found] as const] : [];
    }),
  );
}

// With the published range it falls in (CDN, public DNS, crawler), so a ban there gets noticed
export const located = <T extends { ip: string }>(locate: Locate, rows: T[]) =>
  rows.map((row) => ({ ...row, geo: locate(row.ip), safe: safeRangeOf(row.ip) }));

// DB-IP publishes early in the month: the current file may not be out yet
async function fetchDbIp(kind: Kind, now: Date) {
  for (const back of [0, 1]) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
    const res = await fetch(`${DBIP_URL}/dbip-${kind}-lite-${month}.mmdb.gz`, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (res.status === 404) continue;
    if (!res.ok) throw new AppError('UNAVAILABLE', `DB-IP answered HTTP ${res.status}`);
    const packed = Buffer.from(await res.arrayBuffer());
    if (packed.length > LIMITS[kind].packed) throw new AppError('UNAVAILABLE', 'DB-IP file larger than expected');
    return gunzipSync(packed, { maxOutputLength: LIMITS[kind].unpacked });
  }
  throw new AppError('UNAVAILABLE', `No DB-IP ${kind} file for this month or the previous one`);
}

// Reads <dir>/country.mmdb and <dir>/asn.mmdb, DB-IP Lite or MaxMind GeoLite2, and <dir>/city.mmdb when
// there. null dir: no lookup at all.
export function openGeoIp(dir: string | null) {
  const slots = new Map<Kind, Slot>();
  let checkedAt = 0;
  const file = (kind: Kind) => join(dir ?? '', `${kind}.mmdb`);

  function refresh(force = false) {
    if (!dir || (!force && Date.now() - checkedAt < RECHECK_MS)) return;
    checkedAt = Date.now();
    for (const kind of KINDS) {
      let mtimeMs: number;
      try {
        mtimeMs = statSync(file(kind)).mtimeMs;
      } catch {
        slots.delete(kind);
        continue;
      }
      if (slots.get(kind)?.mtimeMs === mtimeMs) continue;
      try {
        slots.set(kind, { reader: new Reader(readFileSync(file(kind))), mtimeMs, error: null });
      } catch (err) {
        // Shown to read tokens too: an fs error message would carry the server path
        const code = (err as NodeJS.ErrnoException).code;
        slots.set(kind, { reader: null, mtimeMs, error: code ?? 'Not a valid MMDB file' });
      }
    }
  }

  const get = (kind: Kind, ip: string) => {
    try {
      return slots.get(kind)?.reader?.get(ip) ?? null;
    } catch {
      // An IPv6 address against an IPv4-only file
      return null;
    }
  };

  const locate: Locate = (ip) => {
    refresh();
    // A network has no single place
    if (isIP(ip) === 0) return null;
    const place = get('city', ip);
    const country = get('country', ip)?.country?.iso_code ?? place?.country?.iso_code ?? null;
    const as = get('asn', ip);
    if (!country && !as) return null;
    const geo = { country, asn: as?.autonomous_system_number ?? null, org: as?.autonomous_system_organization ?? null };
    const at = place?.location;
    if (!at) return geo;
    return { ...geo, city: place.city?.names?.en ?? null, lat: round2(at.latitude), lon: round2(at.longitude) };
  };

  function status(): GeoDbStatus[] {
    refresh(true);
    return KINDS.map((kind) => {
      const slot = slots.get(kind);
      const meta = slot?.reader?.metadata;
      return {
        kind,
        loaded: Boolean(meta),
        type: meta?.databaseType ?? null,
        builtAt: meta ? meta.buildEpoch.toISOString() : null,
        error: slot?.error ?? null,
      };
    });
  }

  let downloading: Promise<void> | null = null;
  // The city file is refreshed with the others once an admin has it, never fetched unasked
  async function fetchAll(only?: Kind) {
    const target = dir as string;
    mkdirSync(target, { recursive: true });
    const kinds = only ? [only] : [...BASE, ...(slots.get('city')?.reader ? ['city' as const] : [])];
    for (const kind of kinds) {
      const data = await fetchDbIp(kind, new Date());
      // Must open before it replaces a working file
      if (!new Reader(data).metadata) throw new Error(`Unreadable ${kind} database`);
      writeFileSync(`${file(kind)}.tmp`, data);
      renameSync(`${file(kind)}.tmp`, file(kind));
    }
  }

  // Only on an admin's request: the one outgoing call, to download.db-ip.com, carries no ban data
  async function download(only?: Kind) {
    if (!dir) throw new AppError('UNAVAILABLE', 'GeoIP is not set up on this server');
    downloading ??= fetchAll(only)
      .catch((err) => {
        if (err instanceof AppError) throw err;
        throw new AppError('UNAVAILABLE', `GeoIP download failed: ${err instanceof Error ? err.message : err}`);
      })
      .finally(() => {
        downloading = null;
      });
    await downloading;
    refresh(true);
  }

  // Set aside, not deleted: an admin may want it back without downloading it again
  function dropCity() {
    if (!dir) return;
    try {
      renameSync(file('city'), `${file('city')}.off`);
    } catch {
      // Already gone
    }
    refresh(true);
  }

  return { locate, status, download, dropCity };
}

export type GeoIp = ReturnType<typeof openGeoIp>;

// Bans and addresses per key of the location, addresses with no key left out
function tally(locate: Locate, ipCounts: { ip: string; count: number }[], keyOf: (geo: IpGeo) => string | null) {
  const rows = new Map<string, { key: string; bans: number; ips: number }>();
  for (const { ip, count } of ipCounts) {
    const key = keyOf(locate(ip));
    if (!key) continue;
    const row = rows.get(key) ?? { key, bans: 0, ips: 0 };
    row.bans += count;
    row.ips += 1;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.bans - a.bans);
}

export const countByCountry = (locate: Locate, ipCounts: { ip: string; count: number }[]): CountryCount[] =>
  tally(locate, ipCounts, (geo) => geo?.country ?? null).map(({ key, ...row }) => ({ country: key, ...row }));

// Places rounded to a tenth of a degree (about 10 km): one point per town, not per address
const PLACES_MAX = 300;
export function countByPlace(locate: Locate, ipCounts: { ip: string; count: number }[]): PlaceCount[] {
  const rows = new Map<string, PlaceCount>();
  for (const { ip, count } of ipCounts) {
    const geo = locate(ip);
    if (geo?.lat == null || geo.lon == null) continue;
    const lat = Math.round(geo.lat * 10) / 10;
    const lon = Math.round(geo.lon * 10) / 10;
    const key = `${lat},${lon}`;
    const row = rows.get(key) ?? { lat, lon, city: geo.city ?? null, country: geo.country, bans: 0, ips: 0 };
    row.bans += count;
    row.ips += 1;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.bans - a.bans).slice(0, PLACES_MAX);
}

export const countByOrg = (locate: Locate, ipCounts: { ip: string; count: number }[]): OrgCount[] =>
  tally(locate, ipCounts, (geo) => geo?.org ?? null).map(({ key, ...row }) => ({ org: key, ...row }));
