import { describe, expect, it, vi } from 'vitest';
import { AGENT_MESSAGE_MAX, agentMethods } from '../shared/agents.ts';
import type { AgentHub } from './agentHub.ts';
import { answerCall, replyText } from './agentRpc.ts';
import { agentConnector } from './connectors/agent.ts';
import type { FirewallDump } from './connectors/connector.ts';
import type { hosts } from './db/schema.ts';
import { unpackDump } from './firewallDump.ts';
import { fakeConnector } from './test-utils.ts';

const host = { id: 2, mode: 'agent' } as typeof hosts.$inferSelect;

// About 19 MB of `ipset list -o save`, as on a machine holding a dozen public lists
function bigDump(): FirewallDump {
  const lines = ['create big hash:net family inet hashsize 65536 maxelem 2000000'];
  for (let i = 0; i < 800_000; i++) lines.push(`add big 10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}/32`);
  return { iptables: '*filter\nCOMMIT\n', ipset: lines.join('\n'), nft: null };
}

// The agent answers, the reply crosses the socket as text, the central checks it then unpacks it
function linkTo(dump: FirewallDump) {
  const agent = fakeConnector({ firewall: async () => dump });
  const call = vi.fn(async (_host: number, method: string, params: unknown[]) => {
    const reply = await answerCall(agent, JSON.stringify({ type: 'call', id: 1, method, params }), { write: false });
    if (!reply) throw new Error('no reply');
    const sent = replyText(reply);
    expect(Buffer.byteLength(sent)).toBeLessThan(AGENT_MESSAGE_MAX);
    const received = JSON.parse(sent);
    if (!received.ok) throw new Error(received.error);
    return agentMethods.firewall.result.parse(received.value);
  });
  const online = () => ({ version: '0.25.1', write: false, config: false, blocklists: false });
  return agentConnector({ online, call } as unknown as AgentHub, host);
}

describe('agent firewall dump', () => {
  it('crosses the link packed when it is larger than one message may be', async () => {
    const dump = bigDump();
    expect(Buffer.byteLength(dump.ipset ?? '')).toBeGreaterThan(AGENT_MESSAGE_MAX);
    expect(await linkTo(dump).firewall()).toEqual(dump);
  });

  it('still reads the plain dump of an agent before 0.25.1', async () => {
    const dump = { iptables: null, ipset: 'create s hash:ip family inet', nft: null };
    expect(await unpackDump(dump)).toEqual(dump);
  });

  it('refuses a packed dump it cannot read', async () => {
    await expect(unpackDump({ packed: 'not gzip' })).rejects.toThrow('unreadable firewall dump');
  });

  it('answers an error rather than a message the central would close the link for', () => {
    const huge = { type: 'reply' as const, id: 7, ok: true as const, value: 'x'.repeat(AGENT_MESSAGE_MAX) };
    expect(JSON.parse(replyText(huge))).toEqual({
      type: 'reply',
      id: 7,
      ok: false,
      code: 'UNAVAILABLE',
      error: 'Answer too large for the link to the central',
    });
  });
});
