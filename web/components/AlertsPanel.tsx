import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { AlertRow, AlertsResult } from '../../shared/alerts.ts';
import type { AllowCompare } from '../../shared/allowlist.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { ALL_HOSTS, hostBase, hostsQuery } from '../hosts.ts';
import { IpLink } from '../pages/JailsPage.tsx';
import { useHost } from './HostSwitch.tsx';
import { QueryStatus } from './QueryStatus.tsx';
import { Badge } from './ui.tsx';

const REFRESH_MS = 60_000;
// One read per jail on every instance: not at each refresh
const ALLOW_MS = 10 * 60_000;

// The page where it is explained and set right; admin: only admins can open it. opens: 'check', on the
// check of the instance concerned; 'pick', on that instance (the page shows one at a time)
const PAGES = {
  cloudflareBanned: { to: '/admin/cloudflare', admin: true, opens: 'check' },
  sitesMasked: { to: '/admin/cloudflare', admin: true, opens: 'check' },
  jailsBlind: { to: '/instances', admin: false, opens: 'check' },
  jailsUnreadable: { to: '/instances', admin: false, opens: 'check' },
  filtersStale: { to: '/instances', admin: false, opens: 'check' },
  firewall: { to: '/firewall', admin: false, opens: 'pick' },
  firewallAlign: { to: '/firewall', admin: false, opens: 'pick' },
  blocklist: { to: '/blocklists', admin: false, opens: 'pick' },
  agentOutdated: { to: '/instances', admin: false },
  agentUpdate: { to: '/instances', admin: false },
  cloudflareError: { to: '/admin/cloudflare', admin: true },
  cloudflareHeld: { to: '/admin/cloudflare', admin: true },
  cloudflareFull: { to: '/admin/cloudflare', admin: true },
  cloudflareCapped: { to: '/admin/cloudflare', admin: true },
  notification: { to: '/admin/notifications', admin: true },
  geoip: { to: '/admin/geoip', admin: true },
  exposed: { to: '/allowlist', admin: false },
  allowWide: { to: '/allowlist', admin: false },
} as const;
type Page = { to: (typeof PAGES)[keyof typeof PAGES]['to']; admin: boolean; opens?: 'check' | 'pick' };
type Shown = Omit<AlertRow, 'kind'> & { kind: keyof typeof PAGES };

// From the allow lists: the reader could be banned, or a large part of the Internet never is
function allowAlerts(compare: AllowCompare | undefined, hostId: number): Shown[] {
  const inView = (id: number) => hostId === ALL_HOSTS || id === hostId;
  const wide = compare?.alerts.filter((a) => a.kind === 'wide' && a.hostIds.some(inView)).map((a) => a.entry) ?? [];
  const exposed = compare?.you.filter((y) => y.state === 'exposed' && inView(y.hostId)) ?? [];
  const base = { level: 'warn' as const, ips: [] };
  return [
    ...exposed.map((y) => ({ ...base, kind: 'exposed' as const, hostId: y.hostId, count: 1, names: [] })),
    ...(wide.length
      ? [{ ...base, kind: 'allowWide' as const, hostId: null, count: wide.length, names: wide.slice(0, 5) }]
      : []),
  ];
}

function AlertLine({ alert, host, isAdmin }: Readonly<{ alert: Shown; host?: string; isAdmin: boolean }>) {
  const { t } = useTranslation();
  const { choose } = useHost();
  const page: Page = PAGES[alert.kind];
  const { hostId, count, names, ips } = alert;
  // Addresses are listed when there are some, the count is then theirs
  const more = count - (ips.length || names.length);
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
      <Badge tone={alert.level === 'info' ? 'neutral' : alert.level}>{t(`alerts.level.${alert.level}`)}</Badge>
      <div className="min-w-0 flex-1 basis-64">
        <p>
          {host && <span className="font-mono text-muted">{host} : </span>}
          {t(`alerts.kind.${alert.kind}`, { count })}
        </p>
        {(names.length > 0 || ips.length > 0) && (
          <p className="break-words text-xs text-muted">
            {ips.map((ip) => (
              <span key={ip} className="mr-2 font-mono">
                <IpLink hostId={hostId ?? ALL_HOSTS} ip={ip} />
              </span>
            ))}
            {ips.length > 0 && names.length > 0 && `${t('alerts.by')} `}
            {names.join(', ')}
            {more > 0 && alert.kind !== 'firewall' && ` ${t('alerts.more', { count: more })}`}
          </p>
        )}
      </div>
      {(isAdmin || !page.admin) && (
        <Link
          to={page.to}
          search={page.opens === 'check' && hostId !== null ? { check: hostId } : {}}
          onClick={() => page.opens === 'pick' && hostId !== null && choose(hostId)}
          className="text-accent hover:underline"
        >
          {t('alerts.open')}
        </Link>
      )}
    </li>
  );
}

// What deserves a look on the instance shown, from every check BanviewR runs
export function AlertsPanel({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const isAdmin = useCurrentUser().role === 'admin';
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const query = useQuery({
    queryKey: ['hosts', hostId, 'alerts'],
    queryFn: () => api.get<AlertsResult>(`${hostBase(hostId)}/alerts`),
    refetchInterval: REFRESH_MS,
  });
  const allow = useQuery({
    queryKey: ['all', 'ignoreip'],
    queryFn: () => api.get<{ compare: AllowCompare }>('/all/ignoreip'),
    staleTime: ALLOW_MS,
    refetchInterval: ALLOW_MS,
  });
  const nameOf = (id: number | null) => hosts.find((h) => h.id === id)?.name;
  const { data } = query;
  const alerts: Shown[] = data ? [...data.alerts, ...allowAlerts(allow.data?.compare, hostId)] : [];
  const rank = { danger: 0, warn: 1, info: 2 };
  alerts.sort((a, b) => rank[a.level] - rank[b.level]);
  const unchecked = data?.unchecked.map((id) => nameOf(id) ?? `#${id}`) ?? [];

  return (
    <section
      className={`rounded-lg border bg-bg1 p-4 ${alerts[0]?.level === 'danger' ? 'border-danger/60' : 'border-border'}`}
    >
      <h2 className="text-sm font-semibold">
        {t('alerts.title')}
        {alerts.length > 0 && <span className="ml-2 text-muted">{alerts.length}</span>}
      </h2>
      <QueryStatus query={query} />
      {data && alerts.length === 0 && unchecked.length === 0 && (
        <p className="mt-1 text-sm text-ok">{t('alerts.none')}</p>
      )}
      {unchecked.length > 0 && (
        <p className="mt-1 text-sm text-muted">{t('alerts.unchecked', { names: unchecked.join(', ') })}</p>
      )}
      {alerts.length > 0 && (
        <ul className="mt-1 divide-y divide-border">
          {alerts.map((a) => (
            <AlertLine
              key={`${a.kind}-${a.hostId}-${a.names.join()}`}
              alert={a}
              host={nameOf(a.hostId)}
              isAdmin={isAdmin}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
