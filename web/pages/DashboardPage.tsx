import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BanStats, JailRow, LocatedBan, ThreatRow, UnreachableHost } from '../../shared/fail2ban.ts';
import type { HostRow } from '../../shared/hosts.ts';
import { SEVERITY_LEVELS, type Severity, severity, severityOf, trend, verdict } from '../../shared/severity.ts';
import { api } from '../api.ts';
import { healthQuery, useCurrentUser, useFormatDateTime } from '../auth.ts';
import { AlertsPanel } from '../components/AlertsPanel.tsx';
import { BarAxis, Ring, StackedBars, sum } from '../components/charts.tsx';
import { HostPage } from '../components/HostSwitch.tsx';
import { HostTag, JailsByHost } from '../components/HostTag.tsx';
import { CountryLabel, PlaceCell } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { FigureRow, MainFigure, STAT_CHART_HEIGHT, StatFrame, type Target } from '../components/StatFrame.tsx';
import { Trend } from '../components/Trend.tsx';
import { Badge, ErrorText, factValueClass, frameClass, Notice, Table } from '../components/ui.tsx';
import { dayColumns, hourColumns, LEVEL_STYLE, previousWindow } from '../dashboard.ts';
import { ALL_HOSTS, hostBase, hostsQuery, jailTarget, plainJail } from '../hosts.ts';
import { useJailColors } from '../jailColors.ts';
import type { addressesSearch, JAIL_TABS, STATS_TABS } from '../linkSearch.ts';
import { pagePath } from '../linkSearch.ts';
import { bansKey, IpLink, JailLink } from './JailsPage.tsx';

const REFRESH_MS = 60_000;
const HOURS = 24;

const HOST_PROBLEM = {
  NO_SOCKET: 'dashboard.historyOnly',
  CLIENT_MISSING: 'dashboard.clientMissing',
  AGENT_OFFLINE: 'dashboard.agentOffline',
  UNREACHABLE: 'dashboard.down',
} as const;

// Each machine as its tag, and nothing more while it answers: only a problem is spelled out
function HostState({ host }: Readonly<{ host: HostRow }>) {
  const { t } = useTranslation();
  const { reachable, error } = host.status;
  return (
    <span className="inline-flex items-center gap-2">
      <HostTag hostId={host.id} />
      {!reachable && (
        <Badge tone={error === 'NO_SOCKET' ? 'neutral' : 'danger'}>{t(HOST_PROBLEM[error ?? 'UNREACHABLE'])}</Badge>
      )}
    </span>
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

const addresses = (level: NonNullable<ReturnType<typeof addressesSearch>['level']>): Target => ({
  to: '/stats/{-$tab}',
  params: { tab: 'addresses' },
  search: { period: 'day', level },
});
const toStats = (tab: (typeof STATS_TABS)[number]): Target => ({ to: '/stats/{-$tab}', params: { tab } });
export const jailsTab = (tab: (typeof JAIL_TABS)[number]): Target => ({ to: '/jails/{-$tab}', params: { tab } });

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
    <section className={`min-w-0 rounded-md border border-border bg-bg1 p-4 ${className}`}>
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
        const look = `flex min-h-16 items-center justify-between gap-2 rounded-md px-3 py-2 ${LEVEL_STYLE[level]}`;
        const content = (
          <>
            <span className="flex flex-col">
              <span className="text-xs font-bold uppercase tracking-wider">{t(`dashboard.levels.${level}`)}</span>
              <span className="text-xs opacity-85">{t(`dashboard.levelRules.${level}`)}</span>
            </span>
            <span className={factValueClass}>{levels[level]}</span>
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

// The day in one frame: its bans hour by hour, then the verdict and the other figures as a list
function Overview({ data }: Readonly<{ data: HostData }>) {
  const { t, i18n } = useTranslation();
  const { hours } = useCharts(data);
  const { stats, jails } = data;
  const n = (value: number | undefined) => (value === undefined ? '-' : value.toLocaleString(i18n.language));
  const serious = data.levels.high + data.levels.critical;
  // Without an earlier window to compare, nothing is "rising"
  const word = verdict(data.levels, data.current, data.previous ?? data.current);
  const total = (column: (typeof hours)[number]) => sum(column.parts.map((p) => p.value));
  const peak = hours.reduce((best, c) => (total(c) > total(best) ? c : best), hours[0]);
  // One colour: the split by jail is on the statistics page, and in the tooltip
  const columns = hours.map((c) => ({ ...c, parts: c.parts.map((p) => ({ ...p, color: 'var(--color-accent)' })) }));

  return (
    <StatFrame
      chart={
        <>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <Link {...toStats('live')} className="group">
              <MainFigure value={n(stats?.totalBans)} label={t('dashboard.simple.bans')} />
            </Link>
            <span title={data.change === null ? undefined : t('dashboard.simple.trendHelp')}>
              <Trend change={data.change} />
            </span>
          </div>
          <StackedBars
            columns={columns}
            height={STAT_CHART_HEIGHT}
            label={t('dashboard.perHour')}
            axis={<BarAxis labels={axisOf(hours)} />}
          />
        </>
      }
      heading={
        <>
          <p className="font-semibold text-2xl">{t(`dashboard.verdict.${word}`)}</p>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted text-xs">
            {total(peak) > 0 && <span>{t('dashboard.simple.peak', { hour: peak.label })}</span>}
            {stats?.countries[0] && (
              <Link {...toStats('attackers')} className="hover:text-accent hover:underline">
                {t('dashboard.simple.topCountry')} <CountryLabel code={stats.countries[0].country} />
              </Link>
            )}
          </p>
        </>
      }
    >
      <FigureRow
        danger={serious > 0}
        link={addresses('serious')}
        value={n(stats && serious)}
        label={t('dashboard.simple.serious')}
      />
      <FigureRow link={jailsTab('bans')} value={n(data.active?.length)} label={t('dashboard.simple.bannedNow')} />
      <FigureRow
        link={addresses('all')}
        value={n(stats && data.threats.length)}
        label={t('dashboard.simple.recidivists')}
      />
      <FigureRow
        link={jailsTab('jails')}
        value={jails ? `${jails.filter((j) => j.running).length}/${jails.length}` : '-'}
        label={t('dashboard.simple.jails')}
      />
    </StatFrame>
  );
}

const LATEST_ALERTS = 6;

// The addresses that came back, the latest ban first: a column per fact, each row on one line
function LatestAlerts({ hostId, threats }: Readonly<{ hostId: number; threats: ThreatRow[] }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  if (threats.length === 0) return null;
  const latest = [...threats].sort((a, b) => Date.parse(b.lastBanAt) - Date.parse(a.lastBanAt)).slice(0, LATEST_ALERTS);
  return (
    <section className={`${frameClass} min-w-0 overflow-hidden`}>
      <h2 className="px-4 py-3 font-semibold text-sm">
        <Link {...addresses('all')} className="hover:text-accent hover:underline">
          {t('dashboard.simple.alerts')}
        </Link>
      </h2>
      <Table
        flush
        columns={[
          t('addresses.level'),
          t('jails.ip'),
          t('geoip.place'),
          t('jails.banned'),
          t('addresses.jails'),
          t('addresses.last'),
        ]}
      >
        {latest.map((threat) => {
          const level = severityOf(threat);
          return (
            <tr key={threat.ip}>
              <td>
                <span
                  className={`inline-block min-w-20 rounded px-2 py-0.5 text-center font-semibold text-xs ${LEVEL_STYLE[level]}`}
                >
                  {t(`dashboard.levels.${level}`)}
                </span>
              </td>
              <td className="font-mono">
                <IpLink hostId={hostId} ip={threat.ip} />
              </td>
              <PlaceCell ip={threat.ip} code={threat.geo?.country} />
              <td className="font-semibold tabular-nums">{threat.bans}</td>
              {/* Never folded: the table scrolls sideways instead */}
              <td className="text-muted [&_span]:flex-nowrap">
                <JailsByHost names={threat.jails} linkFrom={hostId} />
              </td>
              <td className="text-muted tabular-nums">{formatDate(threat.lastBanAt)}</td>
            </tr>
          );
        })}
      </Table>
    </section>
  );
}

// Bans now in one jail, and its machine as a tag in the global view
function JailRing({ hostId, jail, max }: Readonly<{ hostId: number; jail: JailRow; max: number }>) {
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const target = hostId === ALL_HOSTS ? jailTarget(jail.name, hostId, hosts) : null;
  const short = target ? plainJail(jail.name) : jail.name;
  return (
    <JailLink
      hostId={hostId}
      name={jail.name}
      className="rounded-md hover:brightness-125 [&:hover_span]:text-accent flex flex-col items-center gap-1.5"
    >
      <Ring size={56} color="var(--color-accent)" thickness={0.07} percent={(jail.currentlyBanned / max) * 100}>
        <span className="font-semibold text-lg">{jail.currentlyBanned}</span>
      </Ring>
      <span className="max-w-full truncate font-mono text-xs text-muted" title={short}>
        {short}
      </span>
      {target && (
        <span className="flex max-w-full [&>span]:max-w-full">
          <HostTag hostId={target.hostId} />
        </span>
      )}
    </JailLink>
  );
}

function SimpleDashboard({ hostId, data }: { hostId: number; data: HostData }) {
  const { t } = useTranslation();
  const { days } = useCharts(data);
  const stats = data.stats;
  const jails = data.jails ?? [];
  const running = jails.filter((j) => j.running);
  // The busiest first; those with nobody banned are only counted
  const busy = running
    .filter((j) => j.currentlyBanned > 0)
    .sort((a, b) => b.currentlyBanned - a.currentlyBanned || a.name.localeCompare(b.name));
  const quiet = running.length - busy.length;
  const week = days(7, 'var(--color-accent)');
  const maxBanned = Math.max(1, ...busy.map((j) => j.currentlyBanned));

  return (
    <div className="space-y-4">
      <Overview data={data} />
      <LatestAlerts hostId={hostId} threats={data.threats} />

      {/* On a wide screen the jails take the whole right half, as tall as the other cards; below them otherwise */}
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="min-w-0 gap-4 md:columns-2 xl:columns-1 2xl:columns-2 [&>*:last-child]:mb-0 [&>*]:mb-4 [&>*]:break-inside-avoid">
          <Panel title={t('dashboard.simple.worst')} link={toStats('attackers')} hint={t('dashboard.simple.last24h')}>
            {(stats?.topIps.length ?? 0) === 0 && <p className="text-sm text-muted">{t('dashboard.empty')}</p>}
            <ul className="space-y-3">
              {stats?.topIps.slice(0, 4).map((row) => (
                <li key={row.ip} className="space-y-1">
                  <p className="flex justify-between text-sm">
                    <span className="font-mono">
                      <IpLink hostId={hostId} ip={row.ip} />{' '}
                      <span className="text-muted">{row.geo?.country ?? ''}</span>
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
        </div>
        <Panel title={t('dashboard.simple.jailsTitle')} hint={t('dashboard.simple.jailsHint')} link={jailsTab('jails')}>
          {!data.jails && <p className="text-sm text-muted">{t('dashboard.simple.noJails')}</p>}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-4">
            {busy.map((jail) => (
              <li key={jail.name} className="min-w-0">
                <JailRing hostId={hostId} jail={jail} max={maxBanned} />
              </li>
            ))}
          </ul>
          {quiet > 0 && (
            <p className={`text-muted text-xs ${busy.length > 0 ? 'mt-4 border-border border-t pt-3' : ''}`}>
              {t('dashboard.simple.quietJails', { count: quiet })}
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}

function HostDashboard({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  // Read again each minute: a machine that stops answering must show
  const hosts = useQuery({ ...hostsQuery, refetchInterval: REFRESH_MS });
  const data = useHostData(hostId, false);
  const list = hosts.data?.hosts ?? [];
  // The global view lists every instance with its state
  const shown = hostId === ALL_HOSTS ? list : list.filter((h) => h.id === hostId);
  if (shown.length === 0) return null;
  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        {shown.map((host) => (
          <HostState key={host.id} host={host} />
        ))}
      </p>
      <QueryStatus query={data.status} />
      {data.unreachable.length > 0 && (
        <Notice tone="danger">
          {t('dashboard.partial', { names: data.unreachable.map((h) => h.name).join(', ') })}
        </Notice>
      )}
      <AlertsPanel hostId={hostId} />
      <SimpleDashboard hostId={hostId} data={data} />
      <Link to={pagePath('/stats')} className="inline-block text-sm text-accent hover:underline">
        {t('dashboard.statsLink')}
      </Link>
    </div>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const health = useQuery({ ...healthQuery, refetchInterval: 5000 });

  return (
    <div className="space-y-4">
      <ErrorText>{health.isError && t('dashboard.serverDown')}</ErrorText>
      <HostPage icon="dashboard" title={t('dashboard.title')} global withMenu>
        {(hostId) => <HostDashboard key={hostId} hostId={hostId} />}
      </HostPage>
    </div>
  );
}
