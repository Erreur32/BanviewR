import { useQuery } from '@tanstack/react-query';
import type { ApprovalRow } from '../shared/approvals.ts';
import type { LocatedBan, ThreatRow } from '../shared/fail2ban.ts';
import type { FirewallAudit } from '../shared/firewall.ts';
import { severityOf } from '../shared/severity.ts';
import { api } from './api.ts';
import { useHost } from './components/HostSwitch.tsx';
import { hostBase } from './hosts.ts';
import { approvalsKey } from './pages/ApprovalsPage.tsx';
import { bansKey } from './pages/JailsPage.tsx';

export type NavBadge = { tone: 'danger' | 'warn' | 'ok'; count?: number };

const REFRESH_MS = 60_000;
// A ban this recent lights the Live entry
const FRESH_MS = 5 * 60_000;

// What waits on the instance chosen in the menu. Same query keys as the pages, so the cache is shared.
export function useNavBadges(): Record<string, NavBadge | undefined> {
  const { hostId = -1 } = useHost();
  const enabled = hostId >= 0;
  const base = hostBase(hostId);
  const threats = useQuery({
    queryKey: ['hosts', hostId, 'threats', 24],
    queryFn: () => api.get<{ threats: ThreatRow[] }>(`${base}/threats?hours=24`),
    refetchInterval: REFRESH_MS,
    enabled,
  });
  const bans = useQuery({
    queryKey: bansKey(hostId),
    queryFn: () => api.get<{ bans: LocatedBan[] }>(`${base}/bans`),
    refetchInterval: REFRESH_MS,
    enabled,
  });
  // The audit runs a dozen processes on the host: only what the Firewall page already fetched
  const firewall = useQuery({
    queryKey: ['hosts', hostId, 'firewall'],
    queryFn: () => api.get<{ audit: FirewallAudit }>(`/hosts/${hostId}/firewall`),
    enabled: false,
  });

  // Changes an AI asked through MCP, on every instance: someone has to decide
  const approvals = useQuery({
    queryKey: approvalsKey(true),
    queryFn: () => api.get<{ approvals: ApprovalRow[] }>('/approvals'),
    refetchInterval: 15_000,
  });
  const waiting = approvals.data?.approvals.length ?? 0;

  const critical = threats.data?.threats.filter((r) => severityOf(r) === 'critical').length ?? 0;
  const issues = firewall.data?.audit.issues.length ?? 0;
  const fresh = bans.data?.bans.some((b) => Date.now() - Date.parse(b.bannedAt) < FRESH_MS) ?? false;
  return {
    // The addresses are a tab of the statistics, which shows the count again
    '/stats': critical ? { tone: 'danger', count: critical } : undefined,
    '/firewall': issues ? { tone: 'warn', count: issues } : undefined,
    '/live': fresh ? { tone: 'ok' } : undefined,
    '/approvals': waiting ? { tone: 'warn', count: waiting } : undefined,
  };
}
