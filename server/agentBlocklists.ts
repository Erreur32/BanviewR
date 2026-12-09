import { lookup } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
import { AGENT_BLOCKLIST_MAX } from '../shared/agents.ts';
import type { BlocklistDirection } from '../shared/blocklists.ts';
import { AppError } from './appError.ts';
import { checkEntry, guardedRanges } from './blocklistGuards.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import { dump } from './connectors/local.ts';
import { formatRange, ipRange } from './ipRange.ts';

// Agent side of the blocklists, served only with AGENT_BLOCKLISTS=true. The central names a list
// bvr-bl-<id>; here it becomes bvr-ag-<id>, so an agent never touches the lists of a central
// running on the same machine, and drops only its own.

const CENTRAL_PREFIX = 'bvr-bl-';
const LOCAL_PREFIX = 'bvr-ag-';
// Lists arriving at the same time: each one is held in memory until it is whole, and all of them
// together never more than one full list, whatever a central sends
const MAX_STAGED = 4;

export const localSet = (set: string) => `${LOCAL_PREFIX}${set.slice(CENTRAL_PREFIX.length)}`;
const centralSet = (set: string) => `${CENTRAL_PREFIX}${set.slice(LOCAL_PREFIX.length)}`;

// This machine's lists, as ipset names them: bvr-ag-3, bvr-ag-3-6, bvr-ag-3-new
export async function ownSets() {
  const names = (await dump('ipset', ['list', '-n'])) ?? '';
  const sets = new Set<string>();
  for (const name of names.split('\n')) {
    const found = /^(bvr-ag-[1-9]\d{0,8})(-6)?(-new)?$/.exec(name.trim());
    if (found?.[1]) sets.add(found[1]);
  }
  return [...sets];
}

// The central's own addresses: blocked outbound, they would cut this agent off
async function centralAddresses(host: string) {
  try {
    return (await lookup(host.replace(/^\[|\]$/g, ''), { all: true })).map((a) => a.address);
  } catch {
    return [];
  }
}

// This machine's own addresses, its public one included (host network): never blocked here
const ownAddresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .flatMap((a) => (a ? [a.address.split('%')[0] as string] : []));

// Plain addresses and networks only, as the firewall writes them: nothing else reaches ipset
const normalized = (entries: string[]) => entries.map(ipRange).flatMap((range) => (range ? [formatRange(range)] : []));

export function agentBlocklists(connector: Fail2banConnector, centralHost: string, listSets = ownSets) {
  const staged = new Map<string, string[]>();

  // Each entry checked again here, against this machine's own protected ranges: the LAN, its DNS
  // servers and the central. A list that got past the central still cannot cut this machine off.
  async function checked(entries: string[]) {
    const guards = guardedRanges([...(await centralAddresses(centralHost)), ...ownAddresses()]);
    const kept: string[] = [];
    let refused = 0;
    let refused6 = 0;
    for (const text of entries) {
      const result = checkEntry(text, guards);
      if ('entry' in result) kept.push(result.entry);
      else if (text.includes(':')) refused6++;
      else refused++;
    }
    return { kept, refused, refused6 };
  }

  return {
    async blocklistStage(set: string, offset: number, chunk: string[]) {
      if (offset === 0 && !staged.has(set) && staged.size >= MAX_STAGED) {
        throw new AppError('CONFLICT', 'Too many lists arriving at once, try again later');
      }
      const list = offset === 0 ? [] : staged.get(set);
      if (list?.length !== offset) {
        staged.delete(set);
        throw new AppError('CONFLICT', 'List chunks out of order: send it again from the start');
      }
      // A list sent again from the start replaces the part it had sent
      const others = [...staged].reduce((n, [name, l]) => (name === set ? n : n + l.length), 0);
      if (others + offset + chunk.length > AGENT_BLOCKLIST_MAX) {
        staged.delete(set);
        throw new AppError('VALIDATION', `More than ${AGENT_BLOCKLIST_MAX} entries at once`);
      }
      for (const entry of chunk) list.push(entry);
      staged.set(set, list);
      return { staged: list.length };
    },
    async blocklistLoad(set: string, direction: BlocklistDirection, total: number) {
      const list = staged.get(set) ?? [];
      staged.delete(set);
      if (list.length !== total) throw new AppError('CONFLICT', 'List incomplete: send it again from the start');
      const { kept, refused, refused6 } = await checked(list);
      const { ipv6Error } = await connector.loadBlocklist(localSet(set), kept, direction);
      return { ipv6Error, refused, refused6 };
    },
    // Entries typed by hand: one protected here refuses the whole change, and says so
    async blocklistAdd(set: string, entries: string[], direction: BlocklistDirection) {
      const { kept, refused, refused6 } = await checked(entries);
      if (refused + refused6) {
        throw new AppError('FORBIDDEN', "Protected on the agent's machine (its LAN, DNS servers or the central)");
      }
      await connector.addToBlocklist(localSet(set), kept, direction);
    },
    blocklistRemove: (set: string, entries: string[]) =>
      connector.removeFromBlocklist(localSet(set), normalized(entries)),
    blocklistDirection: (set: string, direction: BlocklistDirection) =>
      connector.setBlocklistDirection(localSet(set), direction),
    async blocklistDrop(set: string) {
      staged.delete(set);
      await connector.dropBlocklist(localSet(set));
    },
    // Lists deleted or turned off on the central while this agent was away go now
    async blocklistKeep(sets: string[]) {
      const keep = new Set(sets.map(localSet));
      let dropped = 0;
      for (const set of await listSets()) {
        if (keep.has(set)) continue;
        await connector.dropBlocklist(set);
        dropped++;
      }
      return { dropped };
    },
    async blocklistsHolding(sets: string[], ip: string) {
      return (await connector.blocklistsHolding(sets.map(localSet), ip)).map(centralSet);
    },
    // The connection dropped: a list half sent is sent again whole
    clear: () => staged.clear(),
  };
}

export type AgentBlocklists = ReturnType<typeof agentBlocklists>;

// AGENT_BLOCKLISTS off (or AGENT_WRITE off): lists left from before are no longer kept up to
// date, so they go rather than block with stale content
export async function dropOwnSets(connector: Fail2banConnector, listSets = ownSets) {
  const sets = await listSets();
  for (const set of sets) await connector.dropBlocklist(set);
  return sets.length;
}
