import {
  AGENT_BLOCKLISTS_VERSION,
  AGENT_CONFIG_BATCH_VERSION,
  AGENT_CONFIG_VERSION,
  AGENT_DIAGNOSTICS_VERSION,
  AGENT_JAIL_CHECKS_VERSION,
  AGENT_JAIL_EXTRA_VERSION,
  AGENT_JAIL_FILTER_VERSION,
  AGENT_LOGS_VERSION,
  AGENT_PROFILE_VERSION,
  AGENT_SITE_CHECKS_VERSION,
  BLOCKLIST_CHUNK,
  jailExtraKeys,
  olderThan,
} from '../../shared/agents.ts';
import type { AgentHub } from '../agentHub.ts';
import type { hosts } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { unpackDump } from '../firewallDump.ts';
import type { Fail2banConnector } from './connector.ts';
import type { ConnectorReads } from './readOnly.ts';

// An instance reached through its agent's connection. Changes go through only when the agent said
// AGENT_WRITE=true in its hello; otherwise they are refused here, and the agent refuses them too.
// Blocklists need AGENT_BLOCKLISTS=true on top: they write that machine's firewall.
// fail2ban-regex has 15 s on the agent; a config save tests, reloads and checks the jails;
// a list of 500,000 entries is checked and swapped in on the agent
const FILTER_TEST_TIMEOUT_MS = 30_000;
const CONFIG_TIMEOUT_MS = 90_000;
const BLOCKLIST_TIMEOUT_MS = 120_000;
// Every jail through fail2ban-regex, one after the other
const JAIL_CHECKS_TIMEOUT_MS = 180_000;

// A list in messages well under the 1 MiB one frame may carry
const chunks = (entries: string[]) => {
  const parts: string[][] = [];
  for (let at = 0; at < entries.length; at += BLOCKLIST_CHUNK) parts.push(entries.slice(at, at + BLOCKLIST_CHUNK));
  return parts;
};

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
  // Incremental bans, usedns and the log level came with 0.31.0
  const knowsJailExtras = () => {
    const presence = hub.online(id);
    if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
    return !olderThan(presence.version, AGENT_JAIL_EXTRA_VERSION);
  };
  const olderForExtras = () =>
    new AppError(
      'FORBIDDEN',
      `Update this agent to ${AGENT_JAIL_EXTRA_VERSION} or later for incremental bans, usedns and the log level (it runs ${hub.online(id)?.version})`,
    );
  // An agent too old for a read: says what to do instead of asking it
  const since = (version: string, what: string) => {
    const presence = hub.online(id);
    if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
    if (olderThan(presence.version, version)) {
      throw new AppError(
        'FORBIDDEN',
        `Update this agent to ${version} or later for ${what} (it runs ${presence.version})`,
      );
    }
  };
  // The machine profile, the library's dry run and the machine file came with 0.47.0
  const knowsProfile = () => {
    const presence = knowsConfig();
    if (olderThan(presence.version, AGENT_PROFILE_VERSION)) {
      throw new AppError(
        'FORBIDDEN',
        `Update this agent to ${AGENT_PROFILE_VERSION} or later for its machine profile (it runs ${presence.version})`,
      );
    }
    return presence;
  };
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
  // AGENT_CONFIG=read shows the files but refuses any change: say so without asking it
  const changesConfig = () => {
    if (!knowsConfig().configWrite) {
      throw new AppError(
        'FORBIDDEN',
        "AGENT_CONFIG is read on the agent's machine: set it to true to change jail settings and files",
      );
    }
  };
  // Lists can be loaded there: changes allowed, a recent agent, AGENT_BLOCKLISTS=true
  const blocklistsOn = (presence = hub.online(id)) =>
    presence?.write === true && presence.blocklists && !olderThan(presence.version, AGENT_BLOCKLISTS_VERSION);
  const withBlocklists = () => {
    const presence = hub.online(id);
    if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
    if (olderThan(presence.version, AGENT_BLOCKLISTS_VERSION)) {
      throw new AppError(
        'FORBIDDEN',
        `Update this agent to ${AGENT_BLOCKLISTS_VERSION} or later for blocklists (it runs ${presence.version})`,
      );
    }
    if (!blocklistsOn(presence)) {
      throw new AppError(
        'FORBIDDEN',
        "Set AGENT_WRITE=true and AGENT_BLOCKLISTS=true on the agent's machine to load blocklists there",
      );
    }
  };
  // fail2ban's log there: a recent agent with AGENT_LOGS=true
  const withLogs = () => {
    const presence = hub.online(id);
    if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
    if (olderThan(presence.version, AGENT_LOGS_VERSION)) {
      throw new AppError(
        'FORBIDDEN',
        `Update this agent to ${AGENT_LOGS_VERSION} or later for fail2ban's log (it runs ${presence.version})`,
      );
    }
    if (!presence.logs)
      throw new AppError('FORBIDDEN', "Set AGENT_LOGS=true on the agent's machine to read fail2ban's log");
  };
  const reads: ConnectorReads = {
    machineProfile: async () => {
      knowsProfile();
      return hub.call(id, 'machineProfile', [], CONFIG_TIMEOUT_MS);
    },
    dryRunConfig: async (dir, name, content) => {
      knowsProfile();
      await hub.call(id, 'dryRunConfig', [dir, name, content], CONFIG_TIMEOUT_MS);
    },
    status: async () => {
      if (!hub.online(id)) return { reachable: false, version: null, error: 'AGENT_OFFLINE' };
      try {
        return await hub.call(id, 'status', []);
      } catch {
        return { reachable: false, version: null, error: 'UNREACHABLE' };
      }
    },
    listJails: () => hub.call(id, 'listJails', []),
    loglevel: async () => {
      if (!knowsJailExtras()) return null;
      return hub.call(id, 'loglevel', []);
    },
    jail: (name) => hub.call(id, 'jail', [name]),
    jailConfigs: () => hub.call(id, 'jailConfigs', []),
    activeBans: (jails) => {
      const version = hub.online(id)?.version;
      const filters = jails && version && !olderThan(version, AGENT_JAIL_FILTER_VERSION);
      return hub.call(id, 'activeBans', filters ? [jails] : []);
    },
    recentBans: (limit) => hub.call(id, 'recentBans', [limit]),
    bansSince: (since, limit, offset) => hub.call(id, 'bansSince', [since, limit, offset]),
    jailActions: (jail) => hub.call(id, 'jailActions', [jail]),
    actionProperty: (jail, action, property) => hub.call(id, 'actionProperty', [jail, action, property]),
    firewall: () => hub.call(id, 'firewall', []).then(unpackDump),
    logLines: async (query) => {
      withLogs();
      return hub.call(id, 'logLines', [query]);
    },
    attempts: async (windows) => {
      withLogs();
      return hub.call(id, 'attempts', [windows]);
    },
    jailChecks: async () => {
      since(AGENT_JAIL_CHECKS_VERSION, 'the jail checks');
      // fail2ban-regex on each jail in turn: well past a usual call
      return hub.call(id, 'jailChecks', [], JAIL_CHECKS_TIMEOUT_MS);
    },
    siteChecks: async () => {
      since(AGENT_SITE_CHECKS_VERSION, 'the visitor address check');
      return hub.call(id, 'siteChecks', [], FILTER_TEST_TIMEOUT_MS);
    },
    machineFacts: async () => {
      since(AGENT_DIAGNOSTICS_VERSION, 'the diagnostics');
      return hub.call(id, 'machineFacts', []);
    },
    assertBlocklists: withBlocklists,
    // Lists only exist there when the agent serves them
    blocklistsHolding: async (sets, ip) => (blocklistsOn() ? hub.call(id, 'blocklistsHolding', [sets, ip]) : []),
    jailSettings: async (jail) => {
      knowsConfig(false);
      return hub.call(id, 'jailSettings', [jail]);
    },
    // Kept across reloads only if the agent may change anything and can write its jail.d
    configWritable: async () => {
      const presence = hub.online(id);
      if (!presence?.write || !presence.configWrite || olderThan(presence.version, AGENT_CONFIG_VERSION)) return false;
      return hub.call(id, 'configWritable', []).catch(() => false);
    },
    configFiles: async () => {
      const { write, configWrite } = knowsConfig();
      const listing = await hub.call(id, 'configFiles', []);
      if (write && configWrite) return listing;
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
  return {
    ...reads,
    // Sent in chunks, then swapped in whole by the agent once it has them all
    loadBlocklist: async (set, entries, direction) => {
      withBlocklists();
      const parts = chunks(entries);
      if (parts.length === 0) parts.push([]);
      let offset = 0;
      for (const part of parts) {
        await hub.call(id, 'blocklistStage', [set, offset, part]);
        offset += part.length;
      }
      return hub.call(id, 'blocklistLoad', [set, direction, entries.length], BLOCKLIST_TIMEOUT_MS);
    },
    addToBlocklist: async (set, entries, direction) => {
      withBlocklists();
      for (const part of chunks(entries)) await hub.call(id, 'blocklistAdd', [set, part, direction]);
    },
    removeFromBlocklist: async (set, entries) => {
      withBlocklists();
      for (const part of chunks(entries)) await hub.call(id, 'blocklistRemove', [set, part]);
    },
    setBlocklistDirection: async (set, direction) => {
      withBlocklists();
      return hub.call(id, 'blocklistDirection', [set, direction]);
    },
    // An agent away drops it when it comes back (blocklistKeep): the list can go here now
    dropBlocklist: async (set) => {
      if (!hub.online(id)) return;
      withBlocklists();
      await hub.call(id, 'blocklistDrop', [set], BLOCKLIST_TIMEOUT_MS);
    },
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
    setLoglevel: async (level, by) => {
      writable();
      changesConfig();
      if (!knowsJailExtras()) throw olderForExtras();
      return hub.call(id, 'setLoglevel', [level, who(by)], CONFIG_TIMEOUT_MS);
    },
    setJailSettings: async (jail, change, by) => {
      writable();
      changesConfig();
      // An older agent would drop these keys without a word
      if (!knowsJailExtras() && jailExtraKeys.some((key) => change[key] !== undefined)) throw olderForExtras();
      return hub.call(id, 'setJailSettings', [jail, change, who(by)], CONFIG_TIMEOUT_MS);
    },
    writeConfigFile: async (dir, name, content, by) => {
      writable();
      changesConfig();
      await hub.call(id, 'writeConfigFile', [dir, name, content, who(by)], CONFIG_TIMEOUT_MS);
    },
    writeConfigFiles: async (dir, files, by) => {
      writable();
      const presence = knowsConfig();
      changesConfig();
      if (olderThan(presence.version, AGENT_CONFIG_BATCH_VERSION)) {
        throw new AppError(
          'FORBIDDEN',
          `Update this agent to ${AGENT_CONFIG_BATCH_VERSION} or later to write several files at once (it runs ${presence.version})`,
        );
      }
      await hub.call(id, 'writeConfigFiles', [dir, files, who(by)], CONFIG_TIMEOUT_MS);
    },
    setHostActions: async (actions, by) => {
      writable();
      knowsProfile();
      changesConfig();
      await hub.call(id, 'setHostActions', [actions, who(by)], CONFIG_TIMEOUT_MS);
    },
  };
}
