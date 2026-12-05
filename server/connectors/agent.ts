import { AGENT_CONFIG_VERSION } from '../../shared/agents.ts';
import type { AgentHub } from '../agentHub.ts';
import type { hosts } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import type { Fail2banConnector } from './connector.ts';
import { type ConnectorReads, refuseWrites } from './readOnly.ts';

// An instance reached through its agent's connection. Changes go through only when the agent said
// AGENT_WRITE=true in its hello; otherwise they are refused here, and the agent refuses them too.
// Blocklists are refused whatever it says: they stay on the central's own machine for now.
// fail2ban-regex has 15 s on the agent; a config save tests, reloads and checks the jails
const FILTER_TEST_TIMEOUT_MS = 30_000;
const CONFIG_TIMEOUT_MS = 90_000;

// "0.11.1" before "0.17.0": numbers compared one by one
export function olderThan(version: string, wanted: string) {
  const a = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const b = wanted.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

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
  // An older agent would not answer these calls at all: say what to do instead of waiting
  const knowsConfig = (needsConfig = true) => {
    const presence = hub.online(id);
    if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
    if (olderThan(presence.version, AGENT_CONFIG_VERSION)) {
      throw new AppError(
        'FORBIDDEN',
        `Update this agent to ${AGENT_CONFIG_VERSION} or later for jail settings and the config editor (it runs ${presence.version})`,
      );
    }
    // The agent refuses too: this only says why without asking it
    if (needsConfig && !presence.config) {
      throw new AppError('FORBIDDEN', "Set AGENT_CONFIG=true on the agent's machine to reach fail2ban's files");
    }
    return presence;
  };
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
    jailSettings: async (jail) => {
      knowsConfig(false);
      return hub.call(id, 'jailSettings', [jail]);
    },
    // Kept across reloads only if the agent may change anything and can write its jail.d
    configWritable: async () => {
      const presence = hub.online(id);
      if (!presence?.write || !presence.config || olderThan(presence.version, AGENT_CONFIG_VERSION)) return false;
      return hub.call(id, 'configWritable', []).catch(() => false);
    },
    configFiles: async () => {
      const { write } = knowsConfig();
      const listing = await hub.call(id, 'configFiles', []);
      if (write) return listing;
      return { files: listing.files.map((f) => ({ ...f, editable: false })), writable: [] };
    },
    readConfigFile: async (dir, name) => {
      knowsConfig();
      return hub.call(id, 'readConfigFile', [dir, name]);
    },
    testFilter: async (jail, lines, failregex) => {
      knowsConfig(false);
      return hub.call(id, 'testFilter', [jail, lines, failregex ?? null], FILTER_TEST_TIMEOUT_MS);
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
    setJailSettings: async (jail, change, by) => {
      writable();
      knowsConfig();
      return hub.call(id, 'setJailSettings', [jail, change, who(by)], CONFIG_TIMEOUT_MS);
    },
    writeConfigFile: async (dir, name, content, by) => {
      writable();
      knowsConfig();
      await hub.call(id, 'writeConfigFile', [dir, name, content, who(by)], CONFIG_TIMEOUT_MS);
    },
  };
}
