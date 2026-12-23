import { useQuery } from '@tanstack/react-query';
import { Link, type LinkProps } from '@tanstack/react-router';
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BanStats, JailRow, LocatedBan, ThreatRow, UnreachableHost } from '../../shared/fail2ban.ts';
import type { HostRow } from '../../shared/hosts.ts';
import { api } from '../api.ts';
import { healthQuery, useCurrentUser, useFormatDateTime } from '../auth.ts';
import { AlertsPanel } from '../components/AlertsPanel.tsx';
import { BarAxis, Ring, StackedBars, sum } from '../components/charts.tsx';
import { HostSwitch } from '../components/HostSwitch.tsx';
import { CountryLabel } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge } from '../components/ui.tsx';
import {
  dayColumns,
  hourColumns,
  LEVEL_STYLE,
  previousWindow,
  SEVERITY_LEVELS,
  type Severity,
  severity,
  severityOf,
  trend,
  verdict,
} from '../dashboard.ts';
import { ALL_HOSTS, hostBase, hostsQuery } from '../hosts.ts';
import { useJailColors } from '../jailColors.ts';
import type { addressesSearch, JAIL_TABS, STATS_TABS } from '../linkSearch.ts';
import { bansKey, IpLink, JailLink } from './JailsPage.tsx';

const REFRESH_MS = 60_000;
const HOURS = 24;

function formatUptime(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h} h ${m} min` : `${m} min ${seconds % 60} s`;
}

function HostBadge({ host }: { host: HostRow }) {
  const { t } = useTranslation();
  const { status } = host;
  if (status.reachable) return <Badge tone="ok">{t('dashboard.connected', { version: status.version ?? '?' })}</Badge>;
  if (status.error === 'NO_SOCKET') return <Badge>{t('dashboard.historyOnly')}</Badge>;
  return (
    <Badge tone="danger">
      {t(
        status.error === 'CLIENT_MISSING'
          ? 'dashboard.clientMissing'
          : status.error === 'AGENT_OFFLINE'
            ? 'dashboard.agentOffline'
            : 'dashboard.down',
      )}
    </Badge>
  );
}

// Everything both modes show, for one instance. The figures come from BanviewR's history, so they
// work while fail2ban is down; jails and current bans need fail2ban itself.
export function useHostData(hostId: number, withHistory: boolean) {
  const base = hostBase(hostId);
  const options = <T,>(key: unknown[], path: string, enabled = true) => ({
    queryKey: ['hosts', hostId, ...key],
    queryFn: () => api.get<T>(`${base}${path}`),
    refetchInterval: REFRESH_MS,
    enabled,
  });
  const day = useQuery(options<{ stats: BanStats }>(['stats', 1], '/stats?days=1'));
  const fortnight = useQuery(options<{ stats: BanStats }>(['stats', 14], '/stats?days=14'));
  const threats = useQuery(options<{ threats: ThreatRow[] }>(['threats', HOURS], `/threats?hours=${HOURS}`));
  const active = useQuery({
    queryKey: bansKey(hostId),
    queryFn: () => api.get<{ bans: LocatedBan[]; unreachable?: UnreachableHost[] }>(`${base}/bans`),
    refetchInterval: REFRESH_MS,
  });
  const jails = useQuery(options<{ jails: JailRow[]; unreachable?: UnreachableHost[] }>(['jails'], '/jails'));
  const history = useQuery(options<{ bans: LocatedBan[] }>(['history', 8], '/history?limit=8', withHistory));

  const stats = day.data?.stats;
  const colorOf = useJailColors([
    ...(stats?.topJails.map((j) => j.jail) ?? []),
    ...(jails.data?.jails.map((j) => j.name) ?? []),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const current = stats?.totalBans ?? 0;
  const previous = previousWindow(
    fortnight.data?.stats.slots ?? [],
    now,
    HOURS,
    fortnight.data?.stats.firstBanAt ?? null,
  );
  const threatList = threats.data?.threats ?? [];
  const error = day.error ?? fortnight.error ?? threats.error;
  return {
    // The page's figures as one query, for the spinner and the error line
    status: {
      error,
      isPending: day.isPending || active.isPending || jails.isPending,
      isFetching: day.isFetching || fortnight.isFetching || threats.isFetching,
    },
    // Global view: instances whose fail2ban did not answer, left out of the live figures
    unreachable: active.data?.unreachable ?? jails.data?.unreachable ?? [],
    stats,
    slots14: fortnight.data?.stats.slots ?? [],
    threats: threatList,
    active: active.data?.bans,
    jails: jails.data?.jails,
    history: history.data?.bans,
    colorOf,
    now,
    current,
    previous,
    change: trend(current, previous),
    levels: severity(threatList, stats?.uniqueIps ?? 0),
  };
}
export type HostData = ReturnType<typeof useHostData>;

type Target = Pick<LinkProps, 'to' | 'search'>;
const addresses = (level: NonNullable<ReturnType<typeof addressesSearch>['level']>): Target => ({
  to: '/addresses',
  search: { period: 'day', level },
});
const toStats = (tab: (typeof STATS_TABS)[number]): Target => ({ to: '/stats', search: { tab } });
const jailsTab = (tab: (typeof JAIL_TABS)[number]): Target => ({ to: '/jails', search: { tab } });

export function Panel({
  title,
  hint,
  link,
  className = '',
  children,
}: Readonly<{
  title: string;
  hint?: string;
  // The page that says more
  link?: Target;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <section className={`min-w-0 rounded-lg border border-border bg-bg1 p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {link ? (
            <Link {...link} className="hover:text-accent hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
        </h2>
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export function SeverityBand({ levels }: Readonly<{ levels: Severity }>) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {SEVERITY_LEVELS.map((level) => {
        const look = `flex items-center justify-between gap-2 rounded-md px-3 py-2.5 ${LEVEL_STYLE[level]}`;
        const content = (
          <>
            <span className="flex flex-col">
              <span className="text-xs font-bold uppercase tracking-wider">{t(`dashboard.levels.${level}`)}</span>
              <span className="text-xs opacity-85">{t(`dashboard.levelRules.${level}`)}</span>
            </span>
            <span className="text-2xl font-bold tabular-nums">{levels[level]}</span>
          </>
        );
        // The addresses page lists those banned at least twice: info has no row there
        return level === 'info' ? (
          <div key={level} className={look}>
            {content}
          </div>
        ) : (
          <Link key={level} {...addresses(level)} className={`${look} hover:brightness-110`}>
            {content}
          </Link>
        );
      })}
    </div>
  );
}

export function useCharts(data: HostData) {
  const { i18n } = useTranslation();
  const { timezone } = useCurrentUser();
  const hours = hourColumns(data.stats?.slots ?? [], {
    now: data.now,
    hours: HOURS,
    timezone,
    lang: i18n.language,
    colorOf: data.colorOf,
  });
  const days = (count: number, color: string) =>
    dayColumns(data.slots14, { now: data.now, days: count, timezone, lang: i18n.language, color });
  const jailParts = (data.stats?.topJails ?? []).map((j) => ({
    name: j.jail,
    value: j.bans,
    color: data.colorOf(j.jail),
  }));
  return { hours, days, jailParts };
}

export const axisOf = (columns: { label: string }[]) =>
  [columns[0], columns[Math.floor(columns.length / 2)], columns.at(-1)].map((c) => c?.label ?? '');

function Pill({
  value,
  label,
  link,
  strong = false,
}: Readonly<{ value: string; label: string; link: Target; strong?: boolean }>) {
  return (
    <Link {...link} className="group flex items-center gap-3">
      <span
        className={`inline-flex h-12 min-w-12 items-center justify-center rounded-xl px-2.5 text-xl font-bold ${strong ? 'bg-text text-bg0' : 'border border-border bg-bg2'}`}
      >
        {value}
      </span>
      <span className="max-w-24 text-sm leading-tight text-muted group-hover:text-accent group-hover:underline">
        {label}
      </span>
    </Link>
  );
}

const RING_LINK = 'rounded-md hover:brightness-125 [&:hover_span]:text-accent';

function SimpleDashboard({ hostId, data }: { hostId: number; data: HostData }) {
  const { t, i18n } = useTranslation();
  const formatDate = useFormatDateTime();
  const { hours, days } = useCharts(data);
  const stats = data.stats;
  const jails = data.jails ?? [];
  const running = jails.filter((j) => j.running);
  const serious = data.levels.high + data.levels.critical;
  const located = stats?.uniqueIps ? Math.round((sum(stats.countries.map((c) => c.ips)) / stats.uniqueIps) * 100) : 0;
  const peak = hours.reduce(
    (best, c) => (sum(c.parts.map((p) => p.value)) > sum(best.parts.map((p) => p.value)) ? c : best),
    hours[0],
  );
  const week = days(7, 'var(--color-text)');
  const maxBanned = Math.max(1, ...running.map((j) => j.currentlyBanned));
  // Without an earlier window to compare, nothing is "rising"
  const word = verdict(data.levels, data.current, data.previous ?? data.current);
  const n = (value: number | undefined) => (value === undefined ? '-' : value.toLocaleString(i18n.language));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-6">
        <Pill strong link={addresses('serious')} value={n(stats && serious)} label={t('dashboard.simple.serious')} />
        <Pill link={toStats('live')} value={n(stats?.totalBans)} label={t('dashboard.simple.bans')} />
        <Pill link={jailsTab('bans')} value={n(data.active?.length)} label={t('dashboard.simple.bannedNow')} />
        <Pill
          link={addresses('all')}
          value={n(stats && data.threats.length)}
          label={t('dashboard.simple.recidivists')}
        />
        <Pill
          link={jailsTab('jails')}
          value={data.jails ? `${running.length}/${jails.length}` : '-'}
          label={t('dashboard.simple.jails')}
        />
      </div>

      {/* Columns fill top to bottom: worst addresses next to the alerts, the chart and health below */}
      <div className="masonry">
        <Panel title={t('dashboard.simple.alerts')} link={addresses('all')}>
          {data.threats.length === 0 && <p className="text-sm text-muted">{t('dashboard.simple.noAlerts')}</p>}
          <ul className="space-y-4">
            {data.threats.slice(0, 3).map((threat) => {
              const level = severityOf(threat);
              return (
                <li key={threat.ip} className="space-y-1.5">
                  <p className="flex items-center gap-2 text-xs">
                    <span
                      className={`rounded px-2 py-0.5 font-bold uppercase tracking-wide ${level === 'critical' || level === 'high' ? 'bg-text text-bg0' : 'border border-border bg-bg2'}`}
                    >
                      {t(`dashboard.levels.${level}`)}
                    </span>
                    <span className="text-muted">{formatDate(threat.lastBanAt)}</span>
                  </p>
                  <p className="text-sm">
                    <span className="font-mono">
                      <IpLink hostId={hostId} ip={threat.ip} />
                    </span>{' '}
                    <span className="text-muted">
                      {t('dashboard.simple.alertWhat', { count: threat.bans })}{' '}
                      {threat.jails.map((jail, i) => (
                        <Fragment key={jail}>
                          {i > 0 && ', '}
                          <JailLink hostId={hostId} name={jail} />
                        </Fragment>
                      ))}
                    </span>
                  </p>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel title={t('dashboard.simple.worst')} link={toStats('attackers')} hint={t('dashboard.simple.last24h')}>
          {(stats?.topIps.length ?? 0) === 0 && <p className="text-sm text-muted">{t('dashboard.empty')}</p>}
          <ul className="space-y-3">
            {stats?.topIps.slice(0, 4).map((row) => (
              <li key={row.ip} className="space-y-1">
                <p className="flex justify-between text-sm">
                  <span className="font-mono">
                    <IpLink hostId={hostId} ip={row.ip} /> <span className="text-muted">{row.geo?.country ?? ''}</span>
                  </span>
                  <span className="font-semibold">{row.count}</span>
                </p>
                <div className="h-2 rounded bg-bg2">
                  <div
                    className="h-full rounded bg-seq-4"
                    style={{ width: `${(row.count / (stats.topIps[0]?.count || 1)) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title={t('dashboard.perDay', { count: 7 })} link={toStats('trends')}>
          <StackedBars
            columns={week}
            height={150}
            label={t('dashboard.perDay', { count: 7 })}
            axis={<BarAxis labels={axisOf(week)} />}
          />
        </Panel>

        <Panel title={t('dashboard.simple.health')}>
          <div className="flex justify-around gap-4">
            <Link {...jailsTab('jails')} className={RING_LINK}>
              <Ring percent={jails.length ? (running.length / jails.length) * 100 : 0}>
                <span className="text-2xl font-bold">
                  {jails.length ? Math.round((running.length / jails.length) * 100) : 0} %
                </span>
                <span className="text-xs text-muted">{t('dashboard.simple.jailsRunning')}</span>
              </Ring>
            </Link>
            <Link {...toStats('attackers')} className={RING_LINK}>
              <Ring percent={located}>
                <span className="text-2xl font-bold">{located} %</span>
                <span className="text-xs text-muted">{t('dashboard.simple.located')}</span>
              </Ring>
            </Link>
          </div>
        </Panel>

        <Panel title={t('dashboard.simple.jailsTitle')} hint={t('dashboard.simple.jailsHint')} link={jailsTab('jails')}>
          {!data.jails && <p className="text-sm text-muted">{t('dashboard.simple.noJails')}</p>}
          <ul className="grid grid-cols-3 gap-4">
            {running.map((jail) => (
              <li key={jail.name} className="min-w-0">
                <JailLink
                  hostId={hostId}
                  name={jail.name}
                  className={`${RING_LINK} flex flex-col items-center gap-1.5`}
                >
                  <Ring size={56} thickness={0.07} percent={(jail.currentlyBanned / maxBanned) * 100}>
                    <span className="text-lg font-semibold">{jail.currentlyBanned}</span>
                  </Ring>
                  <span className="max-w-full truncate font-mono text-xs text-muted" title={jail.name}>
                    {jail.name}
                  </span>
                </JailLink>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title={t('dashboard.simple.inOneWord')}>
          <p className="text-4xl font-bold">{t(`dashboard.verdict.${word}`)}</p>
          <p className="mt-1 text-sm text-muted">
            {serious > 0
              ? t('dashboard.simple.seriousLine', { count: serious })
              : data.change === null
                ? t('dashboard.noTrend')
                : t('dashboard.simple.trendLine', { value: data.change > 0 ? `+${data.change}` : data.change })}
          </p>
          <ul className="mt-4 space-y-1.5 border-border border-t pt-3 text-sm text-muted">
            {peak && sum(peak.parts.map((p) => p.value)) > 0 && (
              <li>
                <Link {...toStats('live')} className="hover:text-accent hover:underline">
                  {t('dashboard.simple.peak', { hour: peak.label })}
                </Link>
              </li>
            )}
            {stats?.countries[0] && (
              <li>
                <Link {...toStats('attackers')} className="hover:text-accent hover:underline">
                  {t('dashboard.simple.topCountry')} <CountryLabel code={stats.countries[0].country} />
                </Link>
              </li>
            )}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

function HostDashboard({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const hosts = useQuery(hostsQuery);
  const data = useHostData(hostId, false);
  const list = hosts.data?.hosts ?? [];
  // The global view lists every instance with its state
  const shown = hostId === ALL_HOSTS ? list : list.filter((h) => h.id === hostId);
  if (shown.length === 0) return null;
  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {shown.map((host) => (
          <span key={host.id} className="inline-flex items-center gap-2">
            <span className="font-mono">{host.name}</span> <HostBadge host={host} />
          </span>
        ))}
      </p>
      <QueryStatus query={data.status} />
      {data.unreachable.length > 0 && (
        <p className="text-sm text-danger">
          {t('dashboard.partial', { names: data.unreachable.map((h) => h.name).join(', ') })}
        </p>
      )}
      <AlertsPanel hostId={hostId} />
      <SimpleDashboard hostId={hostId} data={data} />
      <Link to="/stats" className="inline-block text-sm text-accent hover:underline">
        {t('dashboard.statsLink')}
      </Link>
    </div>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const health = useQuery({ ...healthQuery, refetchInterval: 5000 });

  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('dashboard.title')}</h1>
      <p className="text-sm">
        {health.isPending && <span className="text-muted">{t('dashboard.connecting')}</span>}
        {health.isError && <span className="text-danger">{t('dashboard.serverDown')}</span>}
        {health.data && (
          <>
            <span className="text-ok">{t('dashboard.serverOk')}</span>
            <span className="text-muted">
              {' '}
              {t('dashboard.versionUptime', { version: health.data.version, uptime: formatUptime(health.data.uptime) })}
            </span>
          </>
        )}
      </p>
      <HostSwitch global>{(hostId) => <HostDashboard key={hostId} hostId={hostId} />}</HostSwitch>
    </div>
  );
}
