import { z } from 'zod';
import { apiErrorCode } from './api.ts';
import { blocklistDirection } from './blocklists.ts';
import {
  CONFIG_FILE_MAX,
  configBatch,
  configDir,
  configFileName,
  configFilesResult,
  EDITABLE_DIRS,
  hostActionsBody,
  machineProfile,
} from './config.ts';
import { machineFacts } from './diagnostics.ts';
import {
  banRow,
  banTarget,
  FILTER_TEST_MAX,
  filterTestBody,
  filterTestResult,
  jailAction,
  jailConfig,
  jailName,
  jailSettings,
  jailSettingsChange,
  jailStatus,
  loglevel,
  unbanTarget,
} from './fail2ban.ts';
import { hostStatus } from './hosts.ts';
import { jailChecks } from './jailChecks.ts';
import { attempt, logQuery, logResult } from './logs.ts';
import { siteChecks } from './siteChecks.ts';

// Wire protocol between an agent and the central, JSON over one WebSocket the agent opens.
// The agent says hello first, then answers the central's calls. Both sides validate every message.

// What an agent sends lands in the history and in notifications (webhooks, Discord, Telegram):
// addresses must be addresses, names stay short
const ip = z.string().regex(/^[0-9a-fA-F:.]{2,45}(\/\d{1,3})?$/, 'Invalid address');
const jail = z.string().min(1).max(128);
const remoteBan = banRow.extend({ ip, jail });

const rawBan = z.object({
  ip,
  jail,
  timeofban: z.number(),
  bantime: z.number(),
  failures: z.number(),
  // Since 0.54.0: the site the ban was about, from its log lines ('' none)
  domain: z.string().max(253).optional(),
  path: z.string().max(200).optional(),
});

export const firewallDump = z.object({
  iptables: z.string().nullable(),
  ipset: z.string().nullable(),
  nft: z.string().nullable(),
  // iptables-legacy rules alone (also inside iptables): '' none, absent from an agent before 0.51.0
  legacy: z.string().nullable().optional(),
});

// Calls from the central end up as fail2ban-client arguments on the agent's machine
const actionName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/, 'Invalid name');

// Who asked a change, written in the agent's log: "user alice from 192.0.2.4"
export const AGENT_BY_MAX = 200;
// Largest message the central takes from an agent: past it the socket is closed
export const AGENT_MESSAGE_MAX = 16 * 1024 * 1024;
const by = z.string().max(AGENT_BY_MAX);
// A change answers nothing
const done = z.unknown();
// The families a list has a set for, and the rules put back. An agent from before this
// check answers nothing: null, the central cannot tell
const blocklistRules = z
  .object({ families: z.number().int().min(0).max(2), restored: z.number().int().min(0).max(100) })
  .nullable()
  .catch(null);
export type BlocklistRules = z.output<typeof blocklistRules>;

// Blocklists on the agent's machine: its own ipsets only, named by the central's list id. Nothing
// else on that firewall can be named, so nothing else can be touched.
export const blocklistSet = z.string().regex(/^bvr-bl-[1-9]\d{0,8}$/, 'Invalid blocklist set');
// Checked again on the agent against its own protected ranges
const blocklistEntry = z.string().min(1).max(64);
// Sent in chunks: one message stays far below the 1 MiB a frame may carry
export const BLOCKLIST_CHUNK = 5000;
export const AGENT_BLOCKLIST_MAX = 500_000;
const chunk = z.array(blocklistEntry).max(BLOCKLIST_CHUNK);
// Entries the agent refused, protected on its machine (its DNS servers, the central's address)
const loaded = z.object({
  ipv6Error: z.string().max(500).nullable(),
  refused: z.number().int().min(0),
  refused6: z.number().int().min(0),
});

// A release number, nothing else: it ends up in a download address on the agent
export const agentVersion = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'Invalid version');

// The connector methods an agent serves: parameters checked on the agent, results on the central.
// Writes are only served when AGENT_WRITE=true on the agent's machine (see agentWrites).
export const agentMethods = {
  status: { params: z.tuple([]), result: hostStatus },
  listJails: { params: z.tuple([]), result: z.array(jailStatus) },
  jail: { params: z.tuple([jailName]), result: jailStatus },
  jailConfigs: { params: z.tuple([]), result: z.array(jailConfig) },
  activeBans: { params: z.tuple([z.array(jailName).max(200).optional()]), result: z.array(remoteBan) },
  recentBans: { params: z.tuple([z.number().int().min(1).max(5000)]), result: z.array(remoteBan) },
  bansSince: {
    params: z.tuple([z.number().int().min(0), z.number().int().min(1).max(5000), z.number().int().min(0)]),
    result: z.array(rawBan),
  },
  jailActions: { params: z.tuple([jailName]), result: z.array(z.string().max(128)) },
  actionProperty: { params: z.tuple([jailName, actionName, actionName]), result: z.string().nullable() },
  // Since 0.25.1 packed (gzip, base64): see server/firewallDump.ts
  firewall: { params: z.tuple([]), result: z.union([firewallDump, z.object({ packed: z.string() })]) },
  ban: { params: z.tuple([jailName, banTarget, by]), result: done },
  unban: { params: z.tuple([jailName, unbanTarget, by]), result: done },
  jailAction: { params: z.tuple([jailName, jailAction, by]), result: done },
  // Since 0.28.0 (AGENT_LOGS_VERSION), with AGENT_LOGS=true: fail2ban's log, read there
  logLines: { params: z.tuple([logQuery]), result: logResult },
  attempts: {
    params: z.tuple([
      z
        .record(
          jail,
          z
            .number()
            .int()
            .min(1)
            .max(366 * 86_400),
        )
        .refine((w) => Object.keys(w).length <= 200),
    ]),
    result: z.object({ readable: z.boolean(), attempts: z.array(attempt.extend({ ip })).max(500) }),
  },
  // Since 0.27.0 (AGENT_DIAGNOSTICS_VERSION)
  machineFacts: { params: z.tuple([]), result: machineFacts },
  // Since 0.59.0 (AGENT_JAIL_CHECKS_VERSION): counts only, so AGENT_LOGS is not needed
  jailChecks: { params: z.tuple([]), result: jailChecks },
  // Since 0.62.0 (AGENT_SITE_CHECKS_VERSION): site names and counts only, no AGENT_LOGS either
  siteChecks: { params: z.tuple([]), result: siteChecks },
  // Since 0.17.0 (AGENT_CONFIG_VERSION): jail settings, filter test and config editor
  jailSettings: { params: z.tuple([jailName]), result: jailSettings },
  configWritable: { params: z.tuple([]), result: z.boolean() },
  testFilter: {
    params: z.tuple([jailName, z.string().max(FILTER_TEST_MAX), filterTestBody.shape.failregex.unwrap().nullable()]),
    result: filterTestResult,
  },
  configFiles: { params: z.tuple([]), result: configFilesResult },
  readConfigFile: { params: z.tuple([configDir, configFileName]), result: z.string().max(CONFIG_FILE_MAX) },
  setJailSettings: {
    params: z.tuple([jailName, jailSettingsChange, by]),
    result: z.object({ persisted: z.boolean() }),
  },
  // Since 0.31.0 (AGENT_JAIL_EXTRA_VERSION): fail2ban's log level
  loglevel: { params: z.tuple([]), result: loglevel.nullable() },
  setLoglevel: { params: z.tuple([loglevel, by]), result: z.object({ persisted: z.boolean() }) },
  writeConfigFile: {
    params: z.tuple([z.enum(EDITABLE_DIRS), configFileName, z.string().max(CONFIG_FILE_MAX).nullable(), by]),
    result: done,
  },
  // Since 0.43.0 (AGENT_CONFIG_BATCH_VERSION): several files, one test and one reload, all or none
  writeConfigFiles: { params: z.tuple([z.enum(EDITABLE_DIRS), configBatch, by]), result: done },
  // Since 0.47.0 (AGENT_PROFILE_VERSION): what the machine's firewall can do, the library's config
  // test on a copy, and the machine's own banactions (plain action.d names, checked there too)
  machineProfile: { params: z.tuple([]), result: machineProfile },
  dryRunConfig: {
    params: z.tuple([z.enum(EDITABLE_DIRS), configFileName, z.string().max(CONFIG_FILE_MAX)]),
    result: done,
  },
  setHostActions: { params: z.tuple([hostActionsBody, by]), result: done },
  // Since 0.22.0 (AGENT_BLOCKLISTS_VERSION): a list arrives in chunks (offset = entries sent before),
  // then blocklistLoad swaps it in whole once the agent has them all
  blocklistStage: {
    params: z.tuple([blocklistSet, z.number().int().min(0).max(AGENT_BLOCKLIST_MAX), chunk]),
    result: z.object({ staged: z.number().int().min(0) }),
  },
  blocklistLoad: {
    params: z.tuple([blocklistSet, blocklistDirection, z.number().int().min(0).max(AGENT_BLOCKLIST_MAX)]),
    result: loaded,
  },
  blocklistAdd: { params: z.tuple([blocklistSet, chunk, blocklistDirection]), result: done },
  blocklistRemove: { params: z.tuple([blocklistSet, chunk]), result: done },
  blocklistDirection: { params: z.tuple([blocklistSet, blocklistDirection]), result: blocklistRules },
  blocklistDrop: { params: z.tuple([blocklistSet]), result: done },
  // The lists the central still has for this machine: any other is dropped here
  blocklistKeep: {
    params: z.tuple([z.array(blocklistSet).max(1000)]),
    result: z.object({ dropped: z.number().int().min(0) }),
  },
  // One ipset test per set on the agent: a few lists per instance, never hundreds
  blocklistsHolding: {
    params: z.tuple([z.array(blocklistSet).max(100), ip]),
    result: z.array(blocklistSet),
  },
  // Since 0.42.0, with AGENT_AUTO_UPDATE=true on a binary agent: it
  // downloads that version from the project's releases itself and checks it against SHA256SUMS.
  // The central picks the version, never the code. The agent restarts on it right after replying.
  selfUpdate: { params: z.tuple([agentVersion]), result: z.object({ from: agentVersion, to: agentVersion }) },
} as const;
// The methods that change fail2ban or the firewall
export const agentWrites: readonly AgentMethod[] = [
  'ban',
  'unban',
  'jailAction',
  'setJailSettings',
  'setLoglevel',
  'writeConfigFile',
  'writeConfigFiles',
  'setHostActions',
  'blocklistStage',
  'blocklistLoad',
  'blocklistAdd',
  'blocklistRemove',
  'blocklistDirection',
  'blocklistDrop',
  'blocklistKeep',
];
// Served only with AGENT_BLOCKLISTS=true on the agent's machine, on top of AGENT_WRITE for the
// changes: they write that machine's firewall
export const agentBlocklistMethods: readonly AgentMethod[] = [
  'blocklistStage',
  'blocklistLoad',
  'blocklistAdd',
  'blocklistRemove',
  'blocklistDirection',
  'blocklistDrop',
  'blocklistKeep',
  'blocklistsHolding',
];
export const AGENT_BLOCKLISTS_VERSION = '0.22.0';
// Served only with AGENT_CONFIG=true on the agent's machine, on top of AGENT_WRITE for the changes:
// fail2ban's files can hold secrets (API keys, mail passwords), and a saved change lasts.
// AGENT_CONFIG=read serves the reads only (agentConfigChanges refused).
export const agentConfigMethods: readonly AgentMethod[] = [
  'configFiles',
  'readConfigFile',
  'writeConfigFile',
  'writeConfigFiles',
  'setJailSettings',
  'setLoglevel',
  'machineProfile',
  'dryRunConfig',
  'setHostActions',
];
export const agentConfigChanges: readonly AgentMethod[] = [
  'writeConfigFile',
  'writeConfigFiles',
  'setHostActions',
  'setJailSettings',
  'setLoglevel',
];
// Older agents do not know the methods above jailSettings: they would not answer them
export const AGENT_CONFIG_VERSION = '0.17.0';
export const AGENT_CONFIG_BATCH_VERSION = '0.43.0';
export const AGENT_PROFILE_VERSION = '0.47.0';

// "0.11.1" before "0.17.0": numbers compared one by one
export function olderThan(version: string, wanted: string) {
  const a = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const b = wanted.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

export const AGENT_DIAGNOSTICS_VERSION = '0.27.0';
export const AGENT_JAIL_CHECKS_VERSION = '0.59.0';
export const AGENT_SITE_CHECKS_VERSION = '0.62.0';
// activeBans keeps the jails asked for before its cap; older agents refuse the parameter
export const AGENT_JAIL_FILTER_VERSION = '0.64.3';
// Served only with AGENT_LOGS=true on the agent's machine: the log names addresses and, in some
// filters' lines, user names
export const agentLogMethods: readonly AgentMethod[] = ['logLines', 'attempts'];
export const AGENT_LOGS_VERSION = '0.28.0';
// Incremental bans (bantime.increment, factor, maxtime) and usedns in the jail settings, fail2ban's log level
export const AGENT_JAIL_EXTRA_VERSION = '0.31.0';
export const jailExtraKeys = ['increment', 'factor', 'maxtime', 'usedns'] as const;
export type AgentMethod = keyof typeof agentMethods;
const methodName = z.enum(Object.keys(agentMethods) as [AgentMethod, ...AgentMethod[]]);

export const agentHello = z.object({
  type: z.literal('hello'),
  version: z.string().max(32),
  write: z.boolean(),
  // Older agents do not say: no config access, no blocklists
  config: z.boolean().default(false),
  // AGENT_CONFIG=read says false; older agents do not say: changes as config says
  configWrite: z.boolean().optional(),
  blocklists: z.boolean().default(false),
  logs: z.boolean().default(false),
  // How it runs: in the Docker image or as the single binary under systemd. Older agents do not say.
  runtime: z.enum(['container', 'binary']).optional(),
  // AGENT_AUTO_UPDATE=true on a binary agent whose folder it may write: it serves selfUpdate
  autoUpdate: z.boolean().default(false),
});

export const agentCall = z.object({
  type: z.literal('call'),
  id: z.number().int(),
  method: methodName,
  params: z.array(z.unknown()).max(8),
});
export type AgentCall = z.infer<typeof agentCall>;

export const agentReply = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('reply'), id: z.number().int(), ok: z.literal(true), value: z.unknown() }),
  z.object({
    type: z.literal('reply'),
    id: z.number().int(),
    ok: z.literal(false),
    code: apiErrorCode,
    error: z.string().max(500),
  }),
]);
export type AgentReply = z.infer<typeof agentReply>;

// A text frame as JSON, undefined when it is not: the schemas then refuse it
export const parseJson = (data: unknown) => {
  try {
    return JSON.parse(String(data)) as unknown;
  } catch {
    return undefined;
  }
};

export const agentBody = z.object({ name: z.string().trim().min(1).max(64) });
export const agentAutoUpdateBody = z.object({ enabled: z.boolean() });

export const enrollResult = z.object({ hostId: z.number(), secret: z.string() });
