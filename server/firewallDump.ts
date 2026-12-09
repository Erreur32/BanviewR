import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { firewallDump } from '../shared/agents.ts';
import { AppError } from './appError.ts';
import type { FirewallDump } from './connectors/connector.ts';

// An agent's firewall dump travels compressed: a machine holding large sets prints tens of
// megabytes from `ipset list`, past what one WebSocket message may carry. The text packs about 5:1.

// What a packed dump may grow back to: what one command may print on the agent, so an agent
// gone bad cannot make the central parse a gigabyte
const UNPACKED_MAX = 128 * 1024 * 1024;

// Off the event loop: tens of megabytes take a few hundred milliseconds
const pack = promisify(gzip);
const unpack = promisify(gunzip);

export const packDump = async (dump: FirewallDump) => ({
  packed: (await pack(JSON.stringify(dump))).toString('base64'),
});

// A plain dump comes from an agent before 0.25.1
export async function unpackDump(value: FirewallDump | { packed: string }): Promise<FirewallDump> {
  if (!('packed' in value)) return value;
  try {
    const text = (await unpack(Buffer.from(value.packed, 'base64'), { maxOutputLength: UNPACKED_MAX })).toString();
    return firewallDump.parse(JSON.parse(text));
  } catch {
    throw new AppError('UNAVAILABLE', 'Agent sent an unreadable firewall dump');
  }
}
