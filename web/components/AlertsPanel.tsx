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
import { HostTag } from './HostTag.tsx';
import { QueryStatus } from './QueryStatus.tsx';
import { Badge } from './ui.tsx';

const REFRESH_MS = 60_000;
// One read per jail on every instance: not at each refresh
const ALLOW_MS = 10 * 60_000;

// The page where it is explained and set right; admin: only admins can open it. opens: 'check', on the
// check of the instance concerned; 'pick', on that instance (the page shows one at a time)
const PAGES = {
  cloudflareBanned: { to: '/external/cloudflare', admin: true, opens: 'check' },
  sitesMasked: { to: '/external/cloudflare', admin: true, opens: 'check' },
  jailsBlind: { to: '/instances', admin: false, opens: 'check' },
  jailsUnreadable: { to: '/instances', admin: false, opens: 'check' },
  filtersStale: { to: '/instances', admin: false, opens: 'check' },
  firewall: { to: '/firewall', admin: false, opens: 'pick' },
  firewallAlign: { to: '/firewall', admin: false, opens: 'pick' },
  firewallUnread: { to: '/firewall', admin: false, opens: 'pick' },
  f2bDatabase: { to: '/instances', admin: false, opens: 'check' },
  f2bLog: { to: '/instances', admin: false, opens: 'check' },
  recidiveBlind: { to: '/instances', admin: false, opens: 'check' },
  historyShort: { to: '/instances', admin: false, opens: 'check' },
  jailsStopped: { to: '/jails', admin: false, opens: 'pick', tab: 'jails' },
  blocklist: { to: '/blocklists', admin: false, opens: 'pick', tab: 'lists' },
  agentOutdated: { to: '/instances', admin: false },
  agentUpdate: { to: '/instances', admin: false },
  cloudflareError: { to: '/external/cloudflare', admin: true },
  cloudflareWaiting: { to: '/external/cloudflare', admin: true },
  cloudflareHeld: { to: '/external/cloudflare', admin: true },
  cloudflareFull: { to: '/external/cloudflare', admin: true },
  cloudflareCapped: { to: '/external/cloudflare', admin: true },
  notification: { to: '/admin/notifications', admin: true },
  geoip: { to: '/external/geoip', admin: true },
  geoipMissing: { to: '/external/geoip', admin: true },
  exposed: { to: '/allowlist', admin: false, tab: 'you' },
  allowWide: { to: '/allowlist', admin: false, tab: 'public' },
} as const;
type Page = {
  to: (typeof PAGES)[keyof typeof PAGES]['to'];
  admin: boolean;
  opens?: 'check' | 'pick';
  tab?: 'you' | 'public' | 'lists' | 'jails';
};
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

function AlertLine({ alert, isAdmin }: Readonly<{ alert: Shown; isAdmin: boolean }>) {
  const { t } = useTranslation();
  const { choose } = useHost();
  const page: Page = PAGES[alert.kind];
  const { hostId, count, names, ips } = alert;
  // Addresses are listed when there are some, the count is then theirs
  const listed = ips.length || names.length;
  const more = listed && count - listed;
  const text = t(`alerts.kind.${alert.kind}`, { count });
  const by = ips.length > 0 && names.length > 0 ? `${t('alerts.by')} ` : '';
  const rest = more > 0 && alert.kind !== 'firewall' ? ` ${t('alerts.more', { count: more })}` : '';
  // One line each: what does not fit is cut, and read in full on hover
  return (
    <li className="flex items-center gap-2 py-1.5 text-sm">
      <span className="shrink-0">
        <Badge tone={alert.level === 'info' ? 'neutral' : alert.level}>{t(`alerts.level.${alert.level}`)}</Badge>
      </span>
      {hostId !== null && (
        <span className="flex shrink-0">
          <HostTag hostId={hostId} />
        </span>
      )}
      <p className="min-w-0 flex-1 truncate" title={`${text} ${ips.join(' ')} ${by}${names.join(', ')}${rest}`}>
        {text}
        <span className="ml-2 text-xs text-muted">
          {ips.map((ip) => (
            <span key={ip} className="mr-2 font-mono">
              <IpLink hostId={hostId ?? ALL_HOSTS} ip={ip} />
            </span>
          ))}
          {by}
          {names.join(', ')}
          {rest}
        </span>
      </p>
      {(isAdmin || !page.admin) && (
        <Link
          to={(page.tab ? `${page.to}/{-$tab}` : page.to) as string}
          params={{ tab: page.tab }}
          search={page.opens === 'check' && hostId !== null ? { check: hostId } : {}}
          onClick={() => page.opens === 'pick' && hostId !== null && choose(hostId)}
          className="shrink-0 text-accent hover:underline"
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
  const nameOf = (id: number) => hosts.find((h) => h.id === id)?.name;
  const { data } = query;
  const alerts: Shown[] = data ? [...data.alerts, ...allowAlerts(allow.data?.compare, hostId)] : [];
  const rank = { danger: 0, warn: 1, info: 2 };
  alerts.sort((a, b) => rank[a.level] - rank[b.level]);
  const unchecked = data?.unchecked.map((id) => nameOf(id) ?? `#${id}`) ?? [];
  // Nothing to look at, or not known yet: no block. A failed check still shows
  if (!query.error && alerts.length === 0 && unchecked.length === 0) return null;

  return (
    <section
      className={`rounded-lg border bg-bg1 p-4 ${alerts[0]?.level === 'danger' ? 'border-danger/60' : 'border-border'}`}
    >
      <h2 className="text-sm font-semibold">
        {t('alerts.title')}
        {alerts.length > 0 && <span className="ml-2 text-muted">{alerts.length}</span>}
      </h2>
      <QueryStatus query={query} />
      {unchecked.length > 0 && (
        <p className="mt-1 text-sm text-muted">{t('alerts.unchecked', { names: unchecked.join(', ') })}</p>
      )}
      {alerts.length > 0 && (
        <ul className="mt-1 divide-y divide-border">
          {alerts.map((a) => (
            <AlertLine key={`${a.kind}-${a.hostId}-${a.names.join()}`} alert={a} isAdmin={isAdmin} />
          ))}
        </ul>
      )}
    </section>
  );
}
