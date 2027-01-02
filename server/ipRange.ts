// IPv4 and IPv6 addresses and networks as number ranges, for blocklists: parsing, the form the
// firewall writes, and overlaps with the ranges no list may hold. No regex with backtracking: lists
// are downloaded from third parties and can hold anything.

export type IpRange = { version: 4 | 6; first: bigint; last: bigint; bits: number };

export const MAX_BITS = { 4: 32, 6: 128 } as const;
const MAPPED = 0xffff00000000n; // ::ffff:0:0/96, IPv4 written as IPv6

const isDigits = (text: string) => text.length > 0 && [...text].every((c) => c >= '0' && c <= '9');
const isHex = (text: string) => text.length > 0 && text.length <= 4 && [...text].every((c) => /[0-9a-fA-F]/.test(c));

function v4(text: string): bigint | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let n = 0n;
  for (const part of parts) {
    if (!isDigits(part) || part.length > 3 || Number(part) > 255) return null;
    n = n * 256n + BigInt(part);
  }
  return n;
}

function v6(text: string): bigint | null {
  if (text.includes('%') || text.split('::').length > 2) return null;
  let groups: string[];
  let tail: string[] = [];
  // An IPv4 tail (::ffff:192.0.2.1) counts for two groups
  const lastColon = text.lastIndexOf(':');
  const end = text.slice(lastColon + 1);
  let body = text;
  if (end.includes('.')) {
    const n = v4(end);
    if (n === null || lastColon === -1) return null;
    tail = [(n >> 16n).toString(16), (n & 0xffffn).toString(16)];
    body = text.slice(0, lastColon + 1);
    if (body.endsWith(':') && !body.endsWith('::')) body = body.slice(0, -1);
  }
  const [head = '', rest] = body.split('::');
  const split = (part: string) => (part === '' ? [] : part.split(':'));
  if (rest === undefined) {
    groups = [...split(head), ...tail];
  } else {
    const known = [...split(head), ...split(rest), ...tail];
    if (known.length > 7) return null;
    groups = [...split(head), ...Array(8 - known.length).fill('0'), ...split(rest), ...tail];
  }
  if (groups.length !== 8 || !groups.every(isHex)) return null;
  return groups.reduce((n, g) => n * 65536n + BigInt(Number.parseInt(g, 16)), 0n);
}

// "203.0.113.0/24", "2001:db8::/32", "::ffff:198.51.100.7": null when it is not one.
// IPv4 written as IPv6 counts as IPv4, as the firewall and fail2ban see it.
export function ipRange(text: string): IpRange | null {
  const slash = text.indexOf('/');
  const address = slash === -1 ? text : text.slice(0, slash);
  const prefix = slash === -1 ? null : text.slice(slash + 1);
  if (prefix !== null && (!isDigits(prefix) || prefix.length > 3)) return null;
  let version: 4 | 6;
  let n: bigint | null;
  let bits: number;
  if (address.includes(':')) {
    version = 6;
    n = v6(address);
    bits = prefix === null ? 128 : Number(prefix);
    if (n !== null && n >> 32n === MAPPED >> 32n && bits >= 96) {
      version = 4;
      n &= 0xffffffffn;
      bits -= 96;
    }
  } else {
    version = 4;
    n = v4(address);
    bits = prefix === null ? 32 : Number(prefix);
  }
  if (n === null || bits > MAX_BITS[version]) return null;
  const size = 1n << BigInt(MAX_BITS[version] - bits);
  const first = n - (n % size);
  return { version, first, last: first + size - 1n, bits };
}

function formatV6(n: bigint) {
  const groups = Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(112 - i * 16)) & 0xffffn));
  // The longest run of zero groups (two at least, the first one on a tie) becomes ::
  let best = { at: -1, length: 1 };
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > best.length) best = { at: i, length: j - i };
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (best.at === -1) return hex.join(':');
  return `${hex.slice(0, best.at).join(':')}::${hex.slice(best.at + best.length).join(':')}`;
}

// As the firewall writes it: network address, no /32 or /128 for one address
export function formatRange({ version, first, bits }: IpRange) {
  const address =
    version === 4 ? [24n, 16n, 8n, 0n].map((shift) => String((first >> shift) & 255n)).join('.') : formatV6(first);
  return bits === MAX_BITS[version] ? address : `${address}/${bits}`;
}

// Who a limit or a lockout counts: an IPv4 address, or the /64 network of an IPv6 one. One machine
// usually holds a whole /64 and can pick a new address in it for each try.
export function clientKey(ip: string) {
  const range = ipRange(ip);
  if (!range) return ip;
  return range.version === 4 ? formatRange(range) : formatRange(ipRange(`${formatRange(range)}/64`) ?? range);
}

// More than a /16 of IPv4 or a /32 of IPv6: whole operators
export const isWide = ({ version, bits }: IpRange) => bits < (version === 4 ? 16 : 32);

export const overlaps = (a: IpRange, b: IpRange) => a.version === b.version && a.first <= b.last && b.first <= a.last;
