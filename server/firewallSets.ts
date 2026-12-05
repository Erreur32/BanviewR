import { eq } from 'drizzle-orm';
import type {
  FirewallSet,
  FirewallSetOwner,
  FirewallSetsResult,
  SetEntriesQuery,
  SetEntriesResult,
} from '../shared/firewallSets.ts';
import { canCopySet } from '../shared/firewallSets.ts';
import type { Caller } from './audit.ts';
import { toBlocklistRow } from './blocklists.ts';
import type { Fail2banConnector, FirewallDump } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { getHost } from './db/queries.ts';
import { blocklists } from './db/schema.ts';
import { AppError } from './errors.ts';
import { parseIpsetSave, parseIptablesSave, parseNft } from './firewallAudit.ts';
import { type IpRange, ipRange, overlaps } from './ipRange.ts';
import { addManualCandidates } from './manualBlocklist.ts';

// Read-only view of the address sets on an instance's machine: ipsets and nftables sets, whoever
// made them. Nothing here changes the firewall.

// The BanviewR lists of the instance, by the set the firewall knows them under
type KnownList = { id: number; name: string | null; set: string };

// Paging and searching a 100 000 entry list reads the firewall once, not on every keystroke
const DUMP_TTL_MS = 60_000;

type Parsed = {
  // The raw dump is not kept: the cache would hold megabytes of text per instance
  readable: FirewallSetsResult['readable'];
  sets: FirewallSet[];
  entries: Map<string, string[]>;
};

// ipset's family names, then nftables' address types
const FAMILIES: Record<string, 'ipv4' | 'ipv6'> = { inet: 'ipv4', inet6: 'ipv6', ipv4_addr: 'ipv4', ipv6_addr: 'ipv6' };

// "create NAME TYPE family inet ...": the type and the family of each ipset
function ipsetHeaders(text: string) {
  const headers = new Map<string, { type: string; family: 'ipv4' | 'ipv6' | null }>();
  for (const line of text.split('\n')) {
    const [verb, name, type = '', ...options] = line.trim().split(/\s+/);
    if (verb !== 'create' || !name) continue;
    const family = options[options.indexOf('family') + 1] ?? '';
    headers.set(name, { type, family: FAMILIES[family] ?? null });
  }
  return headers;
}

// tableName: the nftables table, null for an ipset
function ownerOf(name: string, tableName: string | null, lists: KnownList[]): FirewallSetOwner {
  const list = lists.find((l) => name === l.set || name === `${l.set}-6`);
  if (list) return { kind: 'banviewr', label: list.name, blocklistId: list.id };
  if (tableName === null) {
    // A set left by a list deleted meanwhile still carries the prefix
    if (name.startsWith('bvr-')) return { kind: 'banviewr', label: null, blocklistId: null };
    if (name.startsWith('f2b-')) return { kind: 'fail2ban', label: name.slice(4), blocklistId: null };
  } else if (tableName === 'f2b-table') {
    return { kind: 'fail2ban', label: name.replace(/^addr6?-set-/, ''), blocklistId: null };
  }
  if (name.startsWith('docker') || tableName?.startsWith('docker')) {
    return { kind: 'docker', label: null, blocklistId: null };
  }
  return { kind: 'other', label: null, blocklistId: null };
}

type Entry = { text: string; range: IpRange | null };

// Numeric order (IPv4 first), text order for what is not an address
function compareEntries(a: Entry, b: Entry) {
  if (!a.range && !b.range) return a.text.localeCompare(b.text);
  if (!a.range) return 1;
  if (!b.range) return -1;
  if (a.range.version !== b.range.version) return a.range.version - b.range.version;
  if (a.range.first !== b.range.first) return a.range.first < b.range.first ? -1 : 1;
  return a.range.bits - b.range.bits;
}

// Parsed and sorted once per read of the firewall, whatever the searches and pages
const sorted = new WeakMap<string[], Entry[]>();
function sortedEntries(members: string[]) {
  let entries = sorted.get(members);
  if (!entries) {
    entries = members.map((text) => ({ text, range: ipRange(text) })).sort(compareEntries);
    sorted.set(members, entries);
  }
  return entries;
}

export function parseFirewallSets(dump: FirewallDump, lists: KnownList[]): Parsed {
  const ipt = dump.iptables === null ? null : parseIptablesSave(dump.iptables);
  const sets: FirewallSet[] = [];
  const entries = new Map<string, string[]>();

  if (dump.ipset !== null) {
    const headers = ipsetHeaders(dump.ipset);
    for (const [name, members] of parseIpsetSave(dump.ipset)) {
      const id = `ipset:${name}`;
      const rules = ipt?.rules.filter((r) => r.matchSet === name) ?? [];
      const chains = [...new Set(rules.map((r) => r.chain))];
      const header = headers.get(name);
      entries.set(id, [...members]);
      sets.push({
        id,
        source: 'ipset',
        name,
        table: null,
        type: header?.type ?? '',
        family: header?.family ?? null,
        entries: members.size,
        chains,
        // Unknown without iptables: not reported as unused then
        hooked: ipt === null || chains.length > 0,
        allows: rules.some((r) => r.jump === 'ACCEPT' || r.jump === 'RETURN'),
        owner: ownerOf(name, null, lists),
      });
    }
  }

  const nft = dump.nft === null ? null : parseNft(dump.nft);
  if (nft) {
    for (const [key, members] of nft.sets) {
      const [family = '', tableName = '', name = ''] = key.split(' ');
      const table = `${family} ${tableName}`;
      const type = nft.types.get(key) ?? '';
      const id = `nft:${family}:${tableName}:${name}`;
      entries.set(id, [...members]);
      sets.push({
        id,
        source: 'nft',
        name,
        table,
        type,
        family: FAMILIES[type] ?? null,
        entries: members.size,
        chains: [],
        hooked: (nft.rules.get(table) ?? '').includes(`"@${name}"`),
        // nftables verdicts are not read: such sets are not offered for copy (fail2ban's own)
        allows: false,
        owner: ownerOf(name, tableName, lists),
      });
    }
  }

  // BanviewR's lists first, then fail2ban, then the rest, each by name
  const order = { banviewr: 0, fail2ban: 1, other: 2, docker: 3 };
  sets.sort((a, b) => order[a.owner.kind] - order[b.owner.kind] || a.name.localeCompare(b.name));
  const readable = { ipset: dump.ipset !== null, nftables: dump.nft !== null, iptables: dump.iptables !== null };
  return { readable, sets, entries };
}

export const listedSets = ({ readable, sets }: Parsed): FirewallSetsResult => ({ readable, sets });

// An address or network finds the entries covering or inside it, anything else is matched as text
function matcher(q: string): (entry: Entry) => boolean {
  if (!q) return () => true;
  const range = ipRange(q);
  if (range) return (entry) => entry.range !== null && overlaps(entry.range, range);
  const text = q.toLowerCase();
  return (entry) => entry.text.toLowerCase().includes(text);
}

export function searchEntries(parsed: Parsed, { ids, q, offset, limit }: SetEntriesQuery): SetEntriesResult {
  const all = ids.flatMap((id) => {
    const members = parsed.entries.get(id);
    return members ? sortedEntries(members) : [];
  });
  const matches = all.filter(matcher(q));
  return {
    total: all.length,
    matched: matches.length,
    entries: matches.slice(offset, offset + limit).map((e) => e.text),
    missing: ids.filter((id) => !parsed.entries.has(id)),
    readable: parsed.readable.ipset || parsed.readable.nftables,
  };
}

// The instance's BanviewR lists under the set names its firewall uses
function knownLists(db: Db, hostId: number): KnownList[] {
  const onAgent = getHost(db, hostId).mode === 'agent';
  return db
    .select()
    .from(blocklists)
    .where(eq(blocklists.hostId, hostId))
    .all()
    .map((b) => ({ id: b.id, name: b.kind === 'manual' ? null : b.name, set: toBlocklistRow(b, onAgent).set }));
}

// One read of the firewall per instance every minute at most, whoever asks: lists change it, and
// they drop this cache
const cache = new Map<number, { at: number; parsed: Promise<Parsed> }>();

export function readHostSets(db: Db, connector: Fail2banConnector, hostId: number) {
  const hit = cache.get(hostId);
  if (hit && Date.now() - hit.at < DUMP_TTL_MS) return hit.parsed;
  const lists = knownLists(db, hostId);
  const parsed = connector.firewall().then((dump) => parseFirewallSets(dump, lists));
  // A failed read is not kept: the next call tries again
  parsed.catch(() => cache.delete(hostId));
  cache.set(hostId, { at: Date.now(), parsed });
  return parsed;
}

// A list turned on, off or reloaded: its sets changed, the next read must see it
export const forgetFirewallSets = (hostId: number) => cache.delete(hostId);

// Another tool's set copied into the instance's own list, read afresh: each entry is checked as if
// typed by hand (private ranges, signed-in users refused). The set itself is never touched.
export async function copySetToManual(
  db: Db,
  connector: Fail2banConnector,
  caller: Caller,
  hostId: number,
  id: string,
) {
  forgetFirewallSets(hostId);
  const parsed = await readHostSets(db, connector, hostId);
  const set = parsed.sets.find((s) => s.id === id);
  if (!set) throw new AppError('NOT_FOUND', 'This set is not in the firewall');
  if (!canCopySet(set)) throw new AppError('VALIDATION', 'Only a set of another tool that blocks can be copied');
  const result = await addManualCandidates(db, connector, caller, hostId, parsed.entries.get(id) ?? [], {
    comment: `copied from ${set.name}`,
    expiresInDays: null,
  });
  forgetFirewallSets(hostId);
  return result;
}
