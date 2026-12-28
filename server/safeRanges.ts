import { SAFE_RANGES, type SafeRangeId } from '../shared/safeRanges.ts';
import { isCloudflareWorker } from './allowlist.ts';
import { type IpRange, ipRange, overlaps } from './ipRange.ts';

// Narrowest first: 1.1.1.1 is Cloudflare's resolver before it is Cloudflare's network
const parsed = Object.entries(SAFE_RANGES)
  .flatMap(([id, { ranges }]) => ranges.map((text) => ({ id: id as SafeRangeId, range: ipRange(text) as IpRange })))
  .sort((a, b) => b.range.bits - a.range.bits);

// The published range an address or network falls in, null for most of them
export function safeRangeOf(ip: string): SafeRangeId | null {
  const range = ipRange(ip);
  if (!range) return null;
  return parsed.find((p) => overlaps(p.range, range))?.id ?? null;
}

// The range to warn about when it is banned: Cloudflare's Workers are clients, nobody is cut off with
// them. The bans sent to Cloudflare keep the full list (safeRangeOf): blocked there, its owner's own
// Workers would be too
export const riskyBanOf = (ip: string) => (isCloudflareWorker(ip) ? null : safeRangeOf(ip));
