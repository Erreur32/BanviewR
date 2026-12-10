import { z } from 'zod';
import { storedAlignment } from './firewall.ts';

// fail2ban's own config files, as the config editor shows them. Only .local files in jail.d and
// filter.d can be written: the .conf files are the distribution's, action.d runs root commands.
export const configDir = z.enum(['', 'jail.d', 'filter.d']);
export type ConfigDir = z.infer<typeof configDir>;
export const EDITABLE_DIRS = ['jail.d', 'filter.d'] as const;

export const configFileName = z.string().regex(/^[A-Za-z0-9][\w.-]{0,80}\.(conf|local)$/, 'Invalid file name');
export const CONFIG_FILE_MAX = 256 * 1024;

export const configFileRef = z.object({ dir: configDir, name: configFileName });

export const configFile = z.object({
  dir: configDir,
  name: z.string(),
  size: z.number(),
  // A .local file in a folder BanviewR can write to
  editable: z.boolean(),
});
export type ConfigFile = z.infer<typeof configFile>;

export const configFilesResult = z.object({
  files: z.array(configFile),
  // Folders BanviewR can write to (mounted read-write)
  writable: z.array(z.enum(EDITABLE_DIRS)),
});

export const configWriteBody = configFileRef.extend({
  content: z.string().max(CONFIG_FILE_MAX),
});

// Several files of one folder written at once (content null: set aside), within one file's size
export const configBatch = z
  .array(z.object({ name: configFileName, content: z.string().max(CONFIG_FILE_MAX).nullable() }))
  .min(1)
  .max(100)
  .refine((files) => files.reduce((n, f) => n + (f.content?.length ?? 0), 0) <= CONFIG_FILE_MAX, 'Too large');

// jail.local made editable: each jail's editable keys copied to jail.d/<jail>.local, read after it,
// so fail2ban runs the same values. jail.local itself is left as it is.
export const splitJailLocalBody = z.object({
  // false: only the plan, nothing written
  apply: z.boolean(),
  // Only these jails; all the ones that can move when left out
  jails: z.array(z.string().max(80)).max(200).optional(),
});
export const splitJailLocalResult = z.object({
  jails: z.array(
    z.object({
      jail: z.string(),
      file: z.string(),
      // Keys copied to the new file, and keys left in jail.local only (actions and other root commands)
      keys: z.array(z.string()),
      kept: z.array(z.string()),
      // Why it cannot move, null when it can
      skipped: z.enum(['EXISTS', 'NAME', 'NO_KEYS']).nullable(),
    }),
  ),
  written: z.array(z.string()),
});
export type SplitJailLocalResult = z.infer<typeof splitJailLocalResult>;

// A .conf filter made editable: copied to the .local of the same name, which fail2ban reads after it
export const filterLocalBody = z.object({ name: configFileName.refine((n) => n.endsWith('.conf'), 'A .conf file') });

// A jail.d or filter.d file copied to other instances, as the .local of the same name. With
// filters, the filters a jail file names come along where the target has none of that name.
export const configCopyBody = z.object({
  from: z.object({ hostId: z.number().int().positive(), dir: z.enum(EDITABLE_DIRS), name: configFileName }),
  to: z.array(z.number().int().positive()).min(1).max(50),
  overwrite: z.boolean(),
  filters: z.boolean(),
});
export const configCopyResult = z.object({
  results: z.array(
    z.object({
      hostId: z.number().int(),
      ok: z.boolean(),
      // Files written there, filters first
      written: z.array(z.string()),
      code: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});
export type ConfigCopyResult = z.infer<typeof configCopyResult>;

// The config library: files kept on the central and linked to instances. Each link says how the
// instance's copy compares: same, differs, missing, or unreachable (the error says why).
// incompatible: fail2ban on that machine would refuse it, or its own banaction cannot work there
// (error says why); sending it is pointless until that is fixed.
export const templateState = z.enum(['same', 'differs', 'missing', 'incompatible', 'unreachable']);
export const configTemplate = z.object({
  id: z.number().int(),
  dir: z.enum(EDITABLE_DIRS),
  name: z.string(),
  content: z.string(),
  updatedAt: z.string(),
  // Linked one by one, and through groups: hosts holds them all, each once
  hostIds: z.array(z.number().int()),
  groupIds: z.array(z.number().int()),
  hosts: z.array(z.object({ hostId: z.number().int(), state: templateState, error: z.string().nullable() })),
});
export type ConfigTemplate = z.infer<typeof configTemplate>;
// Made from an instance's file (its content, that instance linked); a .conf becomes a .local
export const templateCreateBody = z.object({
  from: z.object({ hostId: z.number().int().positive(), dir: z.enum(EDITABLE_DIRS), name: configFileName }),
});
export const templateUpdateBody = z.object({
  content: z.string().min(1).max(CONFIG_FILE_MAX),
  hostIds: z.array(z.number().int().positive()).max(200),
  groupIds: z.array(z.number().int().positive()).max(100).default([]),
});
export const templateHostsBody = z.object({ hostIds: z.array(z.number().int().positive()).min(1).max(200) });
export const templatePullBody = z.object({ hostId: z.number().int().positive() });
export const templatePushResult = z.object({
  results: z.array(
    z.object({ hostId: z.number().int(), ok: z.boolean(), code: z.string().nullable(), error: z.string().nullable() }),
  ),
});
export type TemplatePushResult = z.infer<typeof templatePushResult>;

// Groups of instances ("nft", "ipset", "web"): a template linked to a group goes to every member,
// a machine added to the group later included
export const hostGroup = z.object({
  id: z.number().int(),
  name: z.string(),
  hostIds: z.array(z.number().int()),
});
export type HostGroup = z.infer<typeof hostGroup>;
export const hostGroupBody = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[\p{L}\p{N} ._-]+$/u, 'Letters, digits, spaces, dots, dashes'),
  hostIds: z.array(z.number().int().positive()).max(200),
});

// What a machine's firewall can do, so the library can tell a file that cannot work there.
// Looked for where fail2ban runs; null when BanviewR cannot see that machine's programs (in a
// container next to a host fail2ban, without the host's /usr mounted at /host/usr).
export const FIREWALL_TOOLS = ['iptables', 'ipset', 'nft', 'firewalld', 'ufw'] as const;
export const firewallTool = z.enum(FIREWALL_TOOLS);
export type FirewallTool = z.infer<typeof firewallTool>;
export const firewallTools = z.object({
  iptables: z.boolean(),
  ipset: z.boolean(),
  nft: z.boolean(),
  firewalld: z.boolean(),
  ufw: z.boolean(),
});
export type FirewallTools = z.infer<typeof firewallTools>;
// A plain action.d name: no parameters, nothing a shell could read
export const actionName = z.string().regex(/^[A-Za-z0-9][\w.-]{0,63}$/, 'Invalid action name');
const banactions = z.object({
  banaction: z.string().max(200).nullable(),
  banactionAllports: z.string().max(200).nullable(),
});
export const machineProfile = z.object({
  tools: firewallTools.nullable(),
  // The action.d files there (names without .conf or .local)
  actions: z.array(z.string().max(80)).max(1000),
  // [DEFAULT] as fail2ban reads it, BanviewR's machine file included
  defaults: banactions,
  // BanviewR's machine file (HOST_FILE), null when there is none
  hostFile: banactions.nullable(),
  // The actions each running jail uses now
  jails: z.array(z.object({ jail: z.string().max(128), actions: z.array(z.string().max(128)).max(50) })).max(500),
});
export type MachineProfile = z.infer<typeof machineProfile>;
// jail.d file holding this machine's own [DEFAULT] banaction: the library's templates never set
// one, so the same template works on every machine. Read after jail.local and the other jail.d files.
export const HOST_FILE = 'zz-banviewr-host.local';
export const hostActionsBody = z.object({
  banaction: actionName.nullable(),
  banactionAllports: actionName.nullable(),
});
export type HostActions = z.infer<typeof hostActionsBody>;
// One machine on the library page: its profile, what cannot work there and why
export const machineEntry = z.object({
  hostId: z.number().int(),
  profile: machineProfile.nullable(),
  // Why there is no profile (agent too old, AGENT_CONFIG off, offline)
  error: z.string().nullable(),
  problems: z.array(z.object({ jail: z.string().nullable(), action: z.string(), missing: z.array(firewallTool) })),
  // Last firewall alignment recorded, null before the first check
  alignment: storedAlignment.nullable(),
});
export type MachineEntry = z.infer<typeof machineEntry>;

// The firewall programs an action.d file runs, read from its name (fail2ban's own files follow it).
// Unknown names (mail, cloudflare, route) need none of them.
export function toolsFor(action: string): FirewallTool[] {
  const name = action.toLowerCase();
  if (name.startsWith('firewallcmd')) return ['firewalld'];
  if (name.startsWith('ufw')) return ['ufw'];
  if (name.startsWith('nftables') || name.startsWith('nft-')) return ['nft'];
  if (name.startsWith('iptables') && name.includes('ipset')) return ['iptables', 'ipset'];
  if (name.startsWith('iptables')) return ['iptables'];
  if (name.startsWith('shorewall-ipset')) return ['ipset'];
  return [];
}

// The action a [DEFAULT] value names: "iptables-multiport[blocktype=DROP]" is iptables-multiport,
// "%(banaction_allports)s" names none by itself
export function actionOf(value: string | null) {
  const name = value?.trim().match(/^[A-Za-z0-9][\w.-]*/)?.[0];
  return name ?? null;
}

// The tools an action needs that the machine lacks (none when its tools are unknown)
export function missingTools(action: string, tools: FirewallTools | null): FirewallTool[] {
  if (!tools) return [];
  return toolsFor(action).filter((tool) => !tools[tool]);
}
