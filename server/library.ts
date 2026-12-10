import { createHash } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import {
  actionOf,
  type ConfigTemplate,
  type MachineEntry,
  type MachineProfile,
  missingTools,
} from '../shared/config.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { configTemplateGroups, configTemplateHosts, type configTemplates, hostGroupMembers } from './db/schema.ts';

type Template = typeof configTemplates.$inferSelect;
type HostState = ConfigTemplate['hosts'][number];

// Line ends and trailing blanks do not make a copy differ
export const sameContent = (a: string, b: string) =>
  a.replaceAll('\r\n', '\n').trimEnd() === b.replaceAll('\r\n', '\n').trimEnd();

// Instances linked one by one, groups linked, and every instance the template reaches
export function templateLinks(db: Db, templateId: number) {
  const hostIds = db
    .select({ hostId: configTemplateHosts.hostId })
    .from(configTemplateHosts)
    .where(eq(configTemplateHosts.templateId, templateId))
    .all()
    .map((l) => l.hostId);
  const groupIds = db
    .select({ groupId: configTemplateGroups.groupId })
    .from(configTemplateGroups)
    .where(eq(configTemplateGroups.templateId, templateId))
    .all()
    .map((l) => l.groupId);
  const members = groupIds.length
    ? db
        .select({ hostId: hostGroupMembers.hostId })
        .from(hostGroupMembers)
        .where(inArray(hostGroupMembers.groupId, groupIds))
        .all()
        .map((m) => m.hostId)
    : [];
  return { hostIds, groupIds, all: [...new Set([...hostIds, ...members])].sort((a, b) => a - b) };
}

// What cannot ban on this machine: an action (of a running jail, or the [DEFAULT] banaction every
// template jail inherits) whose firewall program is not installed. Unknown programs: nothing said.
export function machineProblems(profile: MachineProfile): MachineEntry['problems'] {
  const problems: MachineEntry['problems'] = [];
  for (const value of [profile.defaults.banaction, profile.defaults.banactionAllports]) {
    const action = actionOf(value);
    const missing = action ? missingTools(action, profile.tools) : [];
    if (action && missing.length) problems.push({ jail: null, action, missing });
  }
  for (const { jail, actions } of profile.jails) {
    for (const action of actions) {
      const missing = missingTools(action, profile.tools);
      if (missing.length) problems.push({ jail, action, missing });
    }
  }
  return problems;
}

// Why a template jail cannot ban on this machine: the [DEFAULT] banaction it inherits needs a
// program that is not there. null when it can, or when that cannot be told.
export function banactionProblem(profile: MachineProfile | null) {
  if (!profile) return null;
  const action = actionOf(profile.defaults.banaction);
  const missing = action ? missingTools(action, profile.tools) : [];
  return action && missing.length ? `banaction ${action} needs ${missing.join(', ')}, not installed here` : null;
}

// Dry runs are a fail2ban config test each (a second or so): kept a few minutes per content
const DRY_RUN_TTL_MS = 3 * 60_000;
const dryRuns = new Map<string, { at: number; error: string | null }>();
const dryRunKey = (hostId: number, t: Pick<Template, 'dir' | 'name' | 'content'>) =>
  `${hostId}|${t.dir}/${t.name}|${createHash('sha256').update(t.content).digest('hex')}`;
export const forgetDryRuns = (hostId: number) => {
  for (const key of dryRuns.keys()) if (key.startsWith(`${hostId}|`)) dryRuns.delete(key);
};

async function dryRun(c: Fail2banConnector, hostId: number, t: Template) {
  const key = dryRunKey(hostId, t);
  const cached = dryRuns.get(key);
  if (cached && Date.now() - cached.at < DRY_RUN_TTL_MS) return cached.error;
  let error: string | null = null;
  try {
    await c.dryRunConfig(t.dir, t.name, t.content);
  } catch (err) {
    // Only fail2ban refusing the file says so; an agent too old, without AGENT_CONFIG or gone
    // silent cannot tell, which is no reason to call the file incompatible
    if ((err as { code?: string }).code !== 'VALIDATION') return null;
    error = (err as Error).message;
  }
  dryRuns.set(key, { at: Date.now(), error });
  return error;
}

// One page load asks each instance once, whatever the number of templates
export function instanceReader(connect: (hostId: number) => Fail2banConnector) {
  const files = new Map<number, ReturnType<Fail2banConnector['configFiles']>>();
  const profiles = new Map<number, Promise<MachineProfile | null>>();
  const memo = <T>(map: Map<number, T>, hostId: number, make: () => T) => {
    if (!map.has(hostId)) map.set(hostId, make());
    return map.get(hostId) as T;
  };
  return {
    connect,
    files: (hostId: number) => memo(files, hostId, () => connect(hostId).configFiles()),
    profile: (hostId: number) =>
      memo(profiles, hostId, () =>
        Promise.resolve()
          .then(() => connect(hostId).machineProfile())
          .catch(() => null),
      ),
  };
}
export type InstanceReader = ReturnType<typeof instanceReader>;

// How one instance's copy compares, and whether that machine could take the template at all
export async function hostState(read: InstanceReader, t: Template, hostId: number): Promise<HostState> {
  try {
    const c = read.connect(hostId);
    const { files } = await read.files(hostId);
    let state: HostState['state'] = 'missing';
    if (files.some((f) => f.dir === t.dir && f.name === t.name)) {
      state = sameContent(await c.readConfigFile(t.dir, t.name), t.content) ? 'same' : 'differs';
    }
    if (t.dir === 'jail.d') {
      const problem = banactionProblem(await read.profile(hostId));
      if (problem) return { hostId, state: 'incompatible', error: problem };
    }
    if (state !== 'same') {
      const refused = await dryRun(c, hostId, t);
      if (refused) return { hostId, state: 'incompatible', error: refused };
    }
    return { hostId, state, error: null };
  } catch (err) {
    return { hostId, state: 'unreachable', error: err instanceof Error ? err.message : 'Error' };
  }
}
