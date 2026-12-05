import type { AgentHub } from '../agentHub.ts';
import type { hosts } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import type { Fail2banConnector } from './connector.ts';
import { type ConnectorReads, refuseWrites } from './readOnly.ts';

// An instance reached through its agent's connection. Changes go through only when the agent said
// AGENT_WRITE=true in its hello; otherwise they are refused here, and the agent refuses them too.
// Blocklists are refused whatever it says: they stay on the central's own machine for now.
const noSettings = () =>
  new AppError('FORBIDDEN', 'Jail settings are not available on an instance reached through an agent yet');

export function agentConnector(hub: AgentHub, host: typeof hosts.$inferSelect): Fail2banConnector {
  const id = host.id;
  const writable = () => {
    const presence = hub.online(id);
    if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
    if (!presence.write) {
      throw new AppError('FORBIDDEN', 'Read-only agent: set AGENT_WRITE=true on its machine to allow changes');
    }
  };
  // The central always says who asked: the agent writes it in its machine's log
  const who = (by?: string) => by ?? 'system';
  const reads: ConnectorReads = {
    status: async () => {
      if (!hub.online(id)) return { reachable: false, version: null, error: 'AGENT_OFFLINE' };
      try {
        return await hub.call(id, 'status', []);
      } catch {
        return { reachable: false, version: null, error: 'UNREACHABLE' };
      }
    },
    listJails: () => hub.call(id, 'listJails', []),
    jail: (name) => hub.call(id, 'jail', [name]),
    jailConfigs: () => hub.call(id, 'jailConfigs', []),
    activeBans: () => hub.call(id, 'activeBans', []),
    recentBans: (limit) => hub.call(id, 'recentBans', [limit]),
    bansSince: (since, limit, offset) => hub.call(id, 'bansSince', [since, limit, offset]),
    jailActions: (jail) => hub.call(id, 'jailActions', [jail]),
    actionProperty: (jail, action, property) => hub.call(id, 'actionProperty', [jail, action, property]),
    firewall: () => hub.call(id, 'firewall', []),
    // No blocklist on an agent's machine, so none can hold it
    blocklistsHolding: async () => [],
    // shortcut: jail settings stay on the central's own machine until the agent protocol carries them
    jailSettings: async () => {
      throw noSettings();
    },
    configWritable: async () => false,
    configFiles: async () => {
      throw noSettings();
    },
    readConfigFile: async () => {
      throw noSettings();
    },
    testFilter: async () => {
      throw noSettings();
    },
  };
  const noBlocklists = () =>
    new AppError('FORBIDDEN', 'Blocklists are not available on an instance reached through an agent');
  return {
    ...refuseWrites(reads, noBlocklists),
    ban: async (jail, target, by) => {
      writable();
      await hub.call(id, 'ban', [jail, target, who(by)]);
    },
    unban: async (jail, target, by) => {
      writable();
      await hub.call(id, 'unban', [jail, target, who(by)]);
    },
    jailAction: async (jail, action, by) => {
      writable();
      await hub.call(id, 'jailAction', [jail, action, who(by)]);
    },
    // One by one with the unban the agent knows: no new method its older versions would refuse
    unbanMany: async (jail, targets, by) => {
      writable();
      for (const target of targets) await hub.call(id, 'unban', [jail, target, who(by)]);
    },
    setJailSettings: async () => {
      throw noSettings();
    },
    writeConfigFile: async () => {
      throw noSettings();
    },
  };
}
