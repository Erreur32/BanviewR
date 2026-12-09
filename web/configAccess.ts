import { AGENT_CONFIG_VERSION, olderThan } from '../shared/agents.ts';
import type { Role } from '../shared/auth.ts';
import type { HostRow } from '../shared/hosts.ts';

// What stops a jail's settings from being changed, or a jail from being created, on an instance, and
// what would make the change only half done. Each issue is an i18n key under configAccess.* that
// says what to do about it, so the page can tell the reason instead of just greying things out.
export type AccessIssue =
  | 'readOnly'
  | 'notAdmin'
  | 'agentOffline'
  | 'agentNoWrite'
  | 'agentConfigOff'
  | 'agentConfigRead'
  | 'agentOld'
  | 'jailDirReadOnly'
  | 'notPersistable'
  | 'filterDirReadOnly';

export type ConfigAccess = { blocked: AccessIssue[]; warnings: AccessIssue[] };

export type ConfigAccessInput = {
  purpose: 'edit' | 'create';
  readOnly: boolean;
  role: Role;
  host: HostRow | undefined;
  // jail.d writable there (jail settings answer it): changes kept across a fail2ban reload
  persistable?: boolean;
  // Config folders writable there (config file listing, admins only); undefined while unknown
  writable?: readonly string[];
};

function agentIssues(agent: NonNullable<HostRow['agent']>): AccessIssue[] {
  if (!agent.online) return ['agentOffline'];
  const issues: AccessIssue[] = [];
  if (agent.version && olderThan(agent.version, AGENT_CONFIG_VERSION)) issues.push('agentOld');
  if (!agent.write) issues.push('agentNoWrite');
  if (!agent.config) issues.push('agentConfigOff');
  else if (!agent.configWrite) issues.push('agentConfigRead');
  return issues;
}

export function configAccess({
  purpose,
  readOnly,
  role,
  host,
  persistable,
  writable,
}: ConfigAccessInput): ConfigAccess {
  const blocked: AccessIssue[] = [];
  if (readOnly) blocked.push('readOnly');
  if (role !== 'admin') blocked.push('notAdmin');
  if (host?.mode === 'agent' && host.agent) blocked.push(...agentIssues(host.agent));
  if (purpose === 'create' && writable && !writable.includes('jail.d')) blocked.push('jailDirReadOnly');
  // Half done only matters when the change can be made at all
  if (blocked.length > 0) return { blocked, warnings: [] };
  const warnings: AccessIssue[] = [];
  if (purpose === 'edit' && persistable === false) warnings.push('notPersistable');
  if (purpose === 'create' && writable && !writable.includes('filter.d')) warnings.push('filterDirReadOnly');
  return { blocked, warnings };
}
