import type { AllowKind } from '../shared/allowlist.ts';

// Which local network one address belongs to, null on the Internet: the same ranges as
// server/knownRanges.json, for rows that only carry the address
export function localKind(ip: string): Exclude<AllowKind, 'public' | 'dns'> | null {
  const text = ip.toLowerCase();
  if (text.includes(':')) {
    if (text === '::1') return 'loopback';
    if (/^fe[89ab][0-9a-f]:/.test(text)) return 'linkLocal';
    return /^f[cd][0-9a-f]{2}:/.test(text) ? 'ula' : null;
  }
  const [a, b = 0] = text.split('.').map(Number);
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'linkLocal';
  if (a === 100 && b >= 64 && b < 128) return 'cgnat';
  return a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) ? 'private' : null;
}
