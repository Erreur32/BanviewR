import { describe, expect, it, vi } from 'vitest';
import { agentBlocklists, dropOwnSets, localSet } from './agentBlocklists.ts';
import type { AgentHub } from './agentHub.ts';
import { answerCall } from './agentRpc.ts';
import { agentConnector } from './connectors/agent.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { hosts } from './db/schema.ts';
import { fakeConnector } from './test-utils.ts';

const SET = 'bvr-bl-7';

// The agent's own firewall, as the local connector sees it
function firewall() {
  const sets = new Map<string, string[]>();
  const connector = fakeConnector({
    loadBlocklist: vi.fn(async (set: string, entries: string[]) => {
      sets.set(set, entries);
      return { ipv6Error: null };
    }),
    addToBlocklist: vi.fn(async (set: string, entries: string[]) => {
      sets.set(set, [...(sets.get(set) ?? []), ...entries]);
    }),
    removeFromBlocklist: vi.fn(async (set: string, entries: string[]) => {
      sets.set(
        set,
        (sets.get(set) ?? []).filter((e) => !entries.includes(e)),
      );
    }),
    dropBlocklist: vi.fn(async (set: string) => {
      sets.delete(set);
    }),
    setBlocklistDirection: vi.fn(async () => ({ families: 1, restored: 0 })),
    blocklistsHolding: vi.fn(async (names: string[]) => names.filter((n) => sets.has(n))),
  });
  return { sets, connector };
}

const call = (id: number, method: string, params: unknown[]) => JSON.stringify({ type: 'call', id, method, params });

describe('blocklists on the agent side', () => {
  it('keeps the lists of a central on the same machine apart', () => {
    expect(localSet('bvr-bl-12')).toBe('bvr-ag-12');
  });

  it('takes a list in chunks, in order, then loads it whole', async () => {
    const { sets, connector } = firewall();
    const lists = agentBlocklists(connector, '127.0.0.1', async () => []);
    await lists.blocklistStage(SET, 0, ['198.51.100.0/24']);
    // A chunk sent twice or skipped: the list is sent again from the start
    await expect(lists.blocklistStage(SET, 5, ['203.0.113.9'])).rejects.toThrow('out of order');
    await expect(lists.blocklistLoad(SET, 'in', 1)).rejects.toThrow('incomplete');
    await lists.blocklistStage(SET, 0, ['198.51.100.0/24']);
    await lists.blocklistStage(SET, 1, ['203.0.113.9', '2001:db8::/48']);
    const loaded = await lists.blocklistLoad(SET, 'both', 3);
    expect(loaded).toEqual({ ipv6Error: null, refused: 0, refused6: 0 });
    expect(sets.get('bvr-ag-7')).toEqual(['198.51.100.0/24', '203.0.113.9', '2001:db8::/48']);
    expect(sets.has(SET)).toBe(false);
  });

  it("checks every entry again: never this machine's LAN, the central or a network too wide", async () => {
    const { sets, connector } = firewall();
    const lists = agentBlocklists(connector, '203.0.113.50', async () => []);
    await lists.blocklistStage(SET, 0, [
      '192.168.1.0/24',
      '203.0.113.50',
      '10.0.0.0/8',
      '1.0.0.0/4',
      'fe80::1',
      '198.51.100.7',
    ]);
    expect(await lists.blocklistLoad(SET, 'in', 6)).toEqual({ ipv6Error: null, refused: 4, refused6: 1 });
    expect(sets.get('bvr-ag-7')).toEqual(['198.51.100.7']);
    // Typed by hand: one protected entry refuses the whole change
    await expect(lists.blocklistAdd(SET, ['198.51.100.8', '203.0.113.50'], 'in')).rejects.toThrow('Protected');
    expect(sets.get('bvr-ag-7')).toEqual(['198.51.100.7']);
  });

  it('gives ipset plain addresses only, whatever the central sends', async () => {
    const { sets, connector } = firewall();
    const lists = agentBlocklists(connector, '127.0.0.1', async () => []);
    sets.set('bvr-ag-7', ['198.51.100.7']);
    await lists.blocklistRemove(SET, ['198.51.100.7\nflush', '198.51.100.7/32']);
    expect(connector.removeFromBlocklist).toHaveBeenCalledWith('bvr-ag-7', ['198.51.100.7']);
  });

  it('caps the lists held in memory', async () => {
    const { connector } = firewall();
    const lists = agentBlocklists(connector, '127.0.0.1', async () => []);
    for (const id of [1, 2, 3, 4]) await lists.blocklistStage(`bvr-bl-${id}`, 0, []);
    await expect(lists.blocklistStage('bvr-bl-5', 0, [])).rejects.toThrow('Too many');
    lists.clear();
    await lists.blocklistStage('bvr-bl-5', 0, []);
    // All of them together never more than one full list
    const chunk = Array.from({ length: 5000 }, () => '198.51.100.7');
    for (let at = 0; at < 495_000; at += 5000) await lists.blocklistStage('bvr-bl-1', at, chunk);
    await lists.blocklistStage('bvr-bl-2', 0, chunk);
    await expect(lists.blocklistStage('bvr-bl-3', 0, ['198.51.100.8'])).rejects.toThrow('at once');
    // Sent again from the start, a list does not count twice
    await lists.blocklistStage('bvr-bl-2', 0, chunk);
  });

  it('drops its own lists the central no longer has, and only those', async () => {
    const { sets, connector } = firewall();
    const lists = agentBlocklists(connector, '127.0.0.1', async () => ['bvr-ag-1', 'bvr-ag-2']);
    expect(await lists.blocklistKeep(['bvr-bl-2'])).toEqual({ dropped: 1 });
    expect(connector.dropBlocklist).toHaveBeenCalledWith('bvr-ag-1');
    expect(connector.dropBlocklist).toHaveBeenCalledTimes(1);
    sets.set('bvr-ag-2', ['198.51.100.7']);
    expect(await lists.blocklistsHolding(['bvr-bl-2', 'bvr-bl-3'], '198.51.100.7')).toEqual(['bvr-bl-2']);
    expect(await dropOwnSets(connector, async () => ['bvr-ag-2'])).toBe(1);
  });

  it('refuses every list call without AGENT_BLOCKLISTS, and changes without AGENT_WRITE', async () => {
    const { connector } = firewall();
    const lists = agentBlocklists(connector, '127.0.0.1', async () => []);
    const off = await answerCall(connector, call(1, 'blocklistsHolding', [[SET], '198.51.100.7']), { write: true });
    expect(off).toMatchObject({ ok: false, code: 'FORBIDDEN', error: 'AGENT_BLOCKLISTS is off on the agent' });
    const readOnly = await answerCall(connector, call(2, 'blocklistDrop', [SET]), { write: false, blocklists: lists });
    expect(readOnly).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    // Only its own sets can be named
    for (const set of ['bvr-ag-1', 'f2b-sshd', 'bvr-bl-0', 'bvr-bl-1;x']) {
      const bad = await answerCall(connector, call(3, 'blocklistDrop', [set]), { write: true, blocklists: lists });
      expect(bad).toMatchObject({ ok: false, code: 'VALIDATION' });
    }
    expect(connector.dropBlocklist).not.toHaveBeenCalled();
    const logged = vi.fn();
    const done = await answerCall(connector, call(4, 'blocklistDrop', [SET]), {
      write: true,
      blocklists: lists,
      onWrite: logged,
    });
    expect(done).toMatchObject({ ok: true });
    expect(connector.dropBlocklist).toHaveBeenCalledWith('bvr-ag-7');
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ method: 'blocklistDrop', ok: true }));
  });
});

describe('blocklists through the agent connector', () => {
  const host = { id: 3, mode: 'agent' } as typeof hosts.$inferSelect;
  // The hub in miniature: each call answered by the agent side, as over the socket
  function hubFor(presence: { version: string; write: boolean; blocklists: boolean } | null, agent: Fail2banConnector) {
    const lists = agentBlocklists(agent, '127.0.0.1', async () => []);
    let id = 0;
    const call = vi.fn(async (_host: number, method: string, params: unknown[]) => {
      const reply = await answerCall(agent, JSON.stringify({ type: 'call', id: ++id, method, params }), {
        write: presence?.write ?? false,
        blocklists: presence?.blocklists ? lists : null,
      });
      if (!reply?.ok) throw new Error(reply?.error);
      return reply.value;
    });
    const online = () => (presence ? { ...presence, config: false } : null);
    return { hub: { online, call } as unknown as AgentHub, call };
  }

  it('sends a long list in chunks under one frame, then swaps it in', async () => {
    const { sets, connector } = firewall();
    const { hub, call } = hubFor({ version: '0.22.0', write: true, blocklists: true }, connector);
    const entries = Array.from({ length: 12_001 }, (_, i) => `45.${i >> 16}.${(i >> 8) & 255}.${i & 255}`);
    const result = await agentConnector(hub, host).loadBlocklist(SET, entries, 'in');
    expect(result).toEqual({ ipv6Error: null, refused: 0, refused6: 0 });
    expect(call.mock.calls.map((c) => c[1])).toEqual([
      'blocklistStage',
      'blocklistStage',
      'blocklistStage',
      'blocklistLoad',
    ]);
    expect(call.mock.calls.map((c) => (c[2] as unknown[])[1])).toEqual([0, 5000, 10_000, 'in']);
    expect(sets.get('bvr-ag-7')).toHaveLength(12_001);
    // An empty list empties the sets
    await agentConnector(hub, host).loadBlocklist(SET, [], 'in');
    expect(sets.get('bvr-ag-7')).toEqual([]);
  });

  it('says what to set on the agent, and leaves a drop to its return when it is away', async () => {
    const { connector } = firewall();
    const off = agentConnector(hubFor({ version: '0.22.0', write: true, blocklists: false }, connector).hub, host);
    expect(() => off.assertBlocklists()).toThrow('AGENT_BLOCKLISTS=true');
    await expect(off.addToBlocklist(SET, ['198.51.100.7'], 'in')).rejects.toThrow('AGENT_BLOCKLISTS=true');
    expect(await off.blocklistsHolding([SET], '198.51.100.7')).toEqual([]);
    const old = agentConnector(hubFor({ version: '0.21.0', write: true, blocklists: true }, connector).hub, host);
    expect(() => old.assertBlocklists()).toThrow('Update this agent to 0.22.0');
    const away = agentConnector(hubFor(null, connector).hub, host);
    expect(() => away.assertBlocklists()).toThrow('not connected');
    await away.dropBlocklist(SET);
    expect(connector.dropBlocklist).not.toHaveBeenCalled();
  });
});
