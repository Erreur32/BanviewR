import { promises as dns } from 'node:dns';
import type { IpWhois } from '../shared/ipInfo.ts';
import { AppError } from './appError.ts';

// RDAP lookup of an address, on an explicit click only. rdap.org sends the request on to the
// registry holding the address (RIPE, ARIN, APNIC, LACNIC, AFRINIC), which answers in JSON.

const RDAP_URL = 'https://rdap.org/ip/';
const TIMEOUT_MS = 10_000;
const DNS_TIMEOUT_MS = 3000;
const MAX_BYTES = 512 * 1024;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

type VcardField = [string, unknown, string, unknown];
type Entity = { roles?: string[]; vcardArray?: [string, VcardField[]]; entities?: Entity[] };
type Rdap = {
  name?: unknown;
  handle?: unknown;
  startAddress?: unknown;
  endAddress?: unknown;
  country?: unknown;
  type?: unknown;
  cidr0_cidrs?: { v4prefix?: string; v6prefix?: string; length?: number }[];
  entities?: Entity[];
  events?: { eventAction?: string; eventDate?: string }[];
};

const vcard = (e: Entity, field: string) =>
  (e.vcardArray?.[1] ?? []).filter((f) => f[0] === field).flatMap((f) => (text(f[3]) ? [text(f[3]) as string] : []));

// Entities nest (a registrant holding its abuse contact): all of them, flat
const flatten = (list: Entity[] = [], depth = 0): Entity[] =>
  depth > 3 ? [] : list.flatMap((e) => [e, ...flatten(e.entities, depth + 1)]);

export function parseRdap(body: Rdap, registry: string | null, hostnames: string[]): IpWhois {
  const entities = flatten(body.entities);
  const withRole = (role: string) => entities.filter((e) => e.roles?.includes(role));
  const holder = [...withRole('registrant'), ...withRole('administrative')].flatMap((e) => vcard(e, 'fn'))[0] ?? null;
  const abuse = [...new Set(withRole('abuse').flatMap((e) => vcard(e, 'email')))]
    .filter((m) => /^[^\s@]+@[^\s@]+$/.test(m))
    .slice(0, 5);
  const event = (action: string) => text(body.events?.find((e) => e.eventAction === action)?.eventDate);
  const start = text(body.startAddress);
  const end = text(body.endAddress);
  return {
    registry,
    name: text(body.name),
    handle: text(body.handle),
    range: start && end ? `${start} - ${end}` : null,
    cidrs: (body.cidr0_cidrs ?? [])
      .flatMap((c) => {
        const prefix = c.v4prefix ?? c.v6prefix;
        return prefix && typeof c.length === 'number' ? [`${prefix}/${c.length}`] : [];
      })
      .slice(0, 10),
    country: text(body.country),
    type: text(body.type),
    holder,
    abuse,
    registered: event('registration'),
    updated: event('last changed'),
    hostnames,
  };
}

async function reverse(ip: string) {
  const timeout = new Promise<string[]>((resolve) => setTimeout(() => resolve([]), DNS_TIMEOUT_MS).unref());
  const names = await Promise.race([dns.reverse(ip).catch(() => []), timeout]);
  return names.slice(0, 5).map((n) => n.slice(0, 253));
}

// ip is checked by the route (node:net isIP): only an address ever goes in the URL
export async function lookupWhois(ip: string, fetcher: typeof fetch = fetch): Promise<IpWhois> {
  const [hostnames, res] = await Promise.all([
    reverse(ip),
    fetcher(`${RDAP_URL}${encodeURIComponent(ip)}`, {
      headers: { accept: 'application/rdap+json, application/json', 'user-agent': 'BanviewR' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((err: Error) => {
      throw new AppError('UNAVAILABLE', err.name === 'TimeoutError' ? 'RDAP timeout' : 'RDAP unreachable');
    }),
  ]);
  if (!res.ok) throw new AppError('UNAVAILABLE', `RDAP answered HTTP ${res.status}`);
  const raw = await res.text();
  if (raw.length > MAX_BYTES) throw new AppError('UNAVAILABLE', 'RDAP answer too large');
  let body: Rdap;
  try {
    body = JSON.parse(raw) as Rdap;
  } catch {
    throw new AppError('UNAVAILABLE', 'RDAP answer is not JSON');
  }
  let registry: string | null = null;
  try {
    registry = res.url ? new URL(res.url).host : null;
  } catch {
    registry = null;
  }
  return parseRdap(body, registry, hostnames);
}
