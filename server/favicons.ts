import * as dns from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import { eq } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { banEvents, settings } from './db/schema.ts';

// Icons of the sites named in the ban history, ported from LogviewR. Opt-in: off until an admin
// turns it on. When on, the server (never the browser) fetches the icon from the site itself, no
// third-party favicon service, so LAN-only sites get their real icon. Only a site already in the
// history is fetched, and narrowly: hostname only (no IP literal, no port), GET, redirects and
// <link rel="icon"> targets on the same base domain, image answers only, size and time capped.

const KEY = 'favicons.fetch';
const TIMEOUT_MS = 3000;
// Whole answer, however slowly it comes
const DEADLINE_MS = 5000;
const MAX_ICON_BYTES = 200 * 1024;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const HIT_TTL_MS = 7 * 24 * 3600_000;
const MISS_TTL_MS = 24 * 3600_000;
const MAX_CACHE_ENTRIES = 1000;
// A data URI can reach about 270 KB: the memory is capped, not only the entry count
const MAX_CACHE_CHARS = 20 * 1024 * 1024;

export const faviconsOn = (db: Db) => db.select().from(settings).where(eq(settings.key, KEY)).get()?.value === true;

export function setFavicons(db: Db, on: boolean) {
  db.insert(settings)
    .values({ key: KEY, value: on })
    .onConflictDoUpdate({ target: settings.key, set: { value: on } })
    .run();
  if (!on) clearFaviconCache();
}

// Only a site the ban history names may be fetched: nobody can make the server call any host
export const knownDomain = (db: Db, domain: string) =>
  db.select({ id: banEvents.id }).from(banEvents).where(eq(banEvents.domain, domain)).limit(1).get() !== undefined;

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

// A plain hostname, lower case, or null (IP literals refused: named sites only)
export function normalizeDomain(input: string): string | null {
  const d = input.trim().toLowerCase().replace(/\.$/, '');
  if (!HOSTNAME.test(d) || /^\d+(\.\d+){3}$/.test(d)) return null;
  return d;
}

// Last two labels (nas.lan.example.fr gives example.fr), no public suffix list
export const baseDomain = (domain: string) => domain.split('.').slice(-2).join('.');

// home.example.fr may redirect to cloud.lan.example.fr (a LAN reverse proxy), not to another site
export function isSameSite(host: string, domain: string) {
  const h = host.toLowerCase();
  const base = baseDomain(domain);
  return h === base || h.endsWith(`.${base}`);
}

// Icon URLs a page declares, best first (rel=icon before apple-touch-icon)
export function extractIconHrefs(html: string): string[] {
  const icons: string[] = [];
  const touch: string[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!href) continue;
    if (/\bapple-touch-icon\b/.test(rel)) touch.push(href);
    else if (/\bicon\b/.test(rel)) icons.push(href);
  }
  return [...icons, ...touch];
}

// Addresses never reached, whatever the site resolves to: the machine itself (loopback,
// unspecified), link-local (cloud metadata 169.254.169.254) and multicast. LAN ranges stay
// allowed: LAN sites are the point.
export function isBlockedAddress(ip: string) {
  let addr = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr);
  if (mapped?.[1]) addr = mapped[1];
  if (net.isIPv4(addr)) {
    const [a = 0, b = 0] = addr.split('.').map(Number);
    return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224;
  }
  if (net.isIPv6(addr)) {
    // A hex-form mapped IPv4 is refused rather than decoded
    return (
      addr === '::' || addr === '::1' || /^fe[89ab]/.test(addr) || addr.startsWith('ff') || addr.startsWith('::ffff:')
    );
  }
  return true;
}

// Checked at connect time, so DNS rebinding cannot slip past it
const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, '', 4);
      return;
    }
    const list = addresses as dns.LookupAddress[];
    const first = list[0];
    if (!first || list.some((a) => isBlockedAddress(a.address))) {
      callback(Object.assign(new Error(`${hostname} resolves to a blocked address`), { code: 'EBLOCKED' }), '', 4);
      return;
    }
    if (options.all) (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    else callback(null, first.address, first.family);
  });
};

export interface FetchResult {
  status: number;
  contentType: string;
  body: Buffer;
  finalUrl?: URL;
}

const CLIENTS: Record<string, typeof http | typeof https> = { 'http:': http, 'https:': https };

// GET one URL, following same-site redirects; null on error, timeout or oversize
function fetchUrl(url: URL, domain: string, maxBytes: number, redirects = 0): Promise<FetchResult | null> {
  return new Promise((resolve) => {
    const lib = CLIENTS[url.protocol];
    if (!lib || !isSameSite(url.hostname, domain) || url.port !== '' || url.username || url.password) {
      resolve(null);
      return;
    }
    const req = lib.request(
      url,
      {
        method: 'GET',
        timeout: TIMEOUT_MS,
        lookup: guardedLookup,
        headers: { 'User-Agent': 'BanviewR-favicon', Accept: '*/*' },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects >= MAX_REDIRECTS) return resolve(null);
          let next: URL;
          try {
            next = new URL(res.headers.location, url);
          } catch {
            return resolve(null);
          }
          fetchUrl(next, domain, maxBytes, redirects + 1).then(resolve, () => resolve(null));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy();
            resolve(null);
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            finalUrl: url,
            status,
            contentType: (String(res.headers['content-type'] ?? '').split(';')[0] ?? '').trim().toLowerCase(),
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', () => resolve(null));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    // The socket timeout restarts with each chunk: a site sending a byte at a time is cut here
    const deadline = setTimeout(() => {
      req.destroy();
      resolve(null);
    }, DEADLINE_MS);
    deadline.unref();
    req.on('close', () => clearTimeout(deadline));
    req.end();
  });
}

// Common icon formats, from the first bytes when the server sends a vague content type
function sniffImageType(body: Buffer): string | null {
  if (body.length < 4) return null;
  if (body[0] === 0x00 && body[1] === 0x00 && body[2] === 0x01 && body[3] === 0x00) return 'image/x-icon';
  if (body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47) return 'image/png';
  if (body[0] === 0xff && body[1] === 0xd8) return 'image/jpeg';
  if (body.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (body.toString('latin1', 0, 4) === 'RIFF' && body.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// An answer as a data URI, or null when it is not a usable image
export function toImageDataUri(r: FetchResult | null): string | null {
  if (r?.status !== 200 || r.body.length === 0) return null;
  // SVG is never sniffed: accepted only when declared, and shown through <img> (no script runs)
  const type = sniffImageType(r.body) ?? (r.contentType === 'image/svg+xml' ? 'image/svg+xml' : null);
  return type ? `data:${type};base64,${r.body.toString('base64')}` : null;
}

async function iconFromPage(page: FetchResult, base: URL, domain: string): Promise<string | null> {
  if (page.status !== 200 || !page.contentType.includes('html')) return null;
  for (const href of extractIconHrefs(page.body.toString('utf8'))) {
    let iconUrl: URL;
    try {
      iconUrl = new URL(href, page.finalUrl ?? base);
    } catch {
      continue;
    }
    const uri = toImageDataUri(await fetchUrl(iconUrl, domain, MAX_ICON_BYTES));
    if (uri) return uri;
  }
  return null;
}

async function resolveFavicon(domain: string): Promise<string> {
  // https first; http also covers sites whose certificate does not verify (self-signed)
  for (const scheme of ['https', 'http'] as const) {
    const base = new URL(`${scheme}://${domain}/`);
    // The icons the home page declares (usually the best), then the usual /favicon.ico
    const page = await fetchUrl(base, domain, MAX_HTML_BYTES);
    const declared = page ? await iconFromPage(page, base, domain) : null;
    if (declared) return declared;
    const uri = toImageDataUri(await fetchUrl(new URL('/favicon.ico', base), domain, MAX_ICON_BYTES));
    if (uri) return uri;
    // The site answered over https: no need to try http
    if (page) break;
  }
  return '';
}

// '' = looked up, nothing found
const cache = new Map<string, { dataUri: string; expires: number }>();
let cacheChars = 0;
const inFlight = new Map<string, Promise<string>>();

function forget(domain: string) {
  const entry = cache.get(domain);
  if (!entry) return;
  cacheChars -= entry.dataUri.length;
  cache.delete(domain);
}

// Oldest entries go first (a Map keeps insertion order) past either cap
function remember(domain: string, dataUri: string) {
  forget(domain);
  while (cache.size > 0 && (cache.size >= MAX_CACHE_ENTRIES || cacheChars + dataUri.length > MAX_CACHE_CHARS)) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    forget(oldest);
  }
  cache.set(domain, { dataUri, expires: Date.now() + (dataUri ? HIT_TTL_MS : MISS_TTL_MS) });
  cacheChars += dataUri.length;
}

// The site's icon as a data URI, '' when none was found. Cached, one fetch at a time per site.
export async function getFavicon(domain: string, resolve = resolveFavicon): Promise<string> {
  const hit = cache.get(domain);
  if (hit && hit.expires > Date.now()) return hit.dataUri;
  const pending = inFlight.get(domain);
  if (pending !== undefined) return pending;
  const p = resolve(domain)
    .catch(() => '')
    .then((dataUri) => {
      remember(domain, dataUri);
      return dataUri;
    })
    .finally(() => inFlight.delete(domain));
  inFlight.set(domain, p);
  return p;
}

export function clearFaviconCache() {
  cache.clear();
  cacheChars = 0;
}
