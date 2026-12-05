import { z } from 'zod';
import ranges from './safeRanges.json' with { type: 'json' };

export const safeRangeId = z.enum(['cloudflare', 'cloudflareDns', 'googleDns', 'quad9', 'googlebot', 'bingbot']);
export type SafeRangeId = z.infer<typeof safeRangeId>;

// Addresses that are almost never worth banning: banning them breaks the site or the machine for
// everyone (a CDN in front of it, the DNS it resolves with, the crawlers that index it). Only ranges
// their owners publish (cloudflare.com/ips, developers.google.com/search/apis/ipranges, bing.com/
// toolbox/bingbot.json), checked locally: no address is sent anywhere to look this up. Let's Encrypt
// is not here on purpose: it validates from addresses it does not publish.
// The ranges themselves live in safeRanges.json: data, not code
type SafeRange = { kind: 'cdn' | 'dns' | 'crawler'; ranges: readonly string[] };
export const SAFE_RANGES: Record<SafeRangeId, SafeRange> = ranges as Record<SafeRangeId, SafeRange>;

export const safeKind = (id: SafeRangeId) => SAFE_RANGES[id].kind;
