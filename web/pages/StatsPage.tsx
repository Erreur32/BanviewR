import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BanStats, JailRow, LocatedBan } from '../../shared/fail2ban.ts';
import { trend } from '../../shared/severity.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { AttackedDomains } from '../components/AttackedDomains.tsx';
import {
  BarAxis,
  type BarColumn,
  BarList,
  type Cell,
  CellGrid,
  Clock,
  Donut,
  Legend,
  LineChart,
  OTHER_COLOR,
  ShareBar,
  StackedBars,
  Swatch,
  sum,
} from '../components/charts.tsx';
import { Picker } from '../components/fields.tsx';
import { HostPage } from '../components/HostSwitch.tsx';
import { JailWithHost } from '../components/HostTag.tsx';
import { CountryLabel, IpOrigin, PlaceCell } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Trend } from '../components/Trend.tsx';
import { Card, Fact, HelpTitle, Loading, Segmented, Table, TabPanel } from '../components/ui.tsx';
import { previousWindow } from '../dashboard.ts';
import { hostBase } from '../hosts.ts';
import { useJailColors } from '../jailColors.ts';
import { STATS_TABS } from '../linkSearch.ts';
import type en from '../locales/en.json';
import { useNavBadges } from '../navBadges.ts';
import { usePersisted } from '../persisted.ts';
import { addDays, calendarWeeks, filterShares, foldSlots, localClock, weekdayOf } from '../stats.ts';
import { useTab } from '../tabs.ts';
import { AddressFilters, HostAddresses, type Period } from './AddressesPage.tsx';
import { IpLink } from './JailsPage.tsx';
import { LiveStats } from './StatsLive.tsx';

const PERIODS = [7, 30, 90, 365, 0];
// Past this many days, one column per week: daily columns would be thinner than a pixel
const WEEKLY_AFTER = 120;
// The server syncs fail2ban once a minute
const REFRESH_MS = 60_000;
const YEAR = 365;
// Its outlines weigh about 40 KB compressed, only fetched when the map format is shown
const WorldMap = lazy(() => import('../components/WorldMap.tsx'));

const TIME_FORMATS = ['bars', 'lines', 'table'] as const;
const SHARE_FORMATS = ['bars', 'segment', 'donut', 'table'] as const;
const WHEN_FORMATS = ['heat', 'clock', 'table'] as const;
// No bars format: the map keeps its ranked countries column, shown or folded from the map itself
const WHERE_FORMATS = ['map', 'table'] as const;

const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
const scroll = 'max-h-96 overflow-y-auto';

// The formats that have a label, so t() can check the key
type ChartFormat = keyof typeof en.stats.formats;

// A chart with its format switch in the header, the choice remembered per chart
function ChartCard<T extends ChartFormat>({
  chart,
  title,
  hint,
  formats,
  children,
}: {
  chart: string;
  title: string;
  hint?: string;
  formats: readonly T[];
  children: (format: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const [format, setFormat] = usePersisted<T>(`bvr.stats.${chart}`, formats, formats[0] as T);
  return (
    <section className="min-w-0 rounded-md border border-border bg-bg1 p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            <HelpTitle help={hint}>{title}</HelpTitle>
          </h2>
        </div>
        <Segmented
          label={t('stats.formatLabel', { chart: title })}
          options={formats.map((value) => ({ value, label: t(`stats.formats.${value as ChartFormat}`) }))}
          value={format}
          onChange={setFormat}
        />
      </div>
      {children(format)}
    </section>
  );
}

function useLabels() {
  const { i18n } = useTranslation();
  // Noon UTC with a UTC format: the date stays the one already folded
  const dayFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' });
  const weekdayFormat = new Intl.DateTimeFormat(i18n.language, { weekday: 'short', timeZone: 'UTC' });
  return {
    day: (date: string) => dayFormat.format(new Date(`${date}T12:00Z`)),
    // 2024-01-01 is a Monday
    weekday: (index: number) => weekdayFormat.format(new Date(Date.UTC(2024, 0, 1 + index, 12))),
  };
}

// Jails past the palette share one gray series, named "other jails"
function useSeries(stats: BanStats) {
  const { t } = useTranslation();
  const colorOf = useJailColors(stats.slots.map((s) => s.jail));
  const nameOf = (jail: string) => (colorOf(jail) === OTHER_COLOR ? t('stats.otherJails') : jail);
  const totals = new Map<string, { color: string; value: number }>();
  for (const row of stats.topJails) {
    const name = nameOf(row.jail);
    const entry = totals.get(name) ?? { color: colorOf(row.jail), value: 0 };
    entry.value += row.bans;
    totals.set(name, entry);
  }
  const parts = [...totals].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.value - a.value);
  return { nameOf, colorOf, parts };
}

function OverTime({ stats, fold }: { stats: BanStats; fold: ReturnType<typeof foldSlots> }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const { nameOf, colorOf, parts } = useSeries(stats);
  // Jails taken out of the chart from its legend
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const toggle = (name: string) =>
    setHidden((was) => {
      const next = new Set(was);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const weekly = fold.days.length > WEEKLY_AFTER;
  const buckets = new Map<string, Map<string, number>>();
  for (const { date } of fold.days) {
    const key = weekly ? addDays(date, -weekdayOf(date)) : date;
    const bucket = buckets.get(key) ?? new Map<string, number>();
    for (const [jail, bans] of fold.jailDays.get(date) ?? []) {
      bucket.set(nameOf(jail), (bucket.get(nameOf(jail)) ?? 0) + bans);
    }
    buckets.set(key, bucket);
  }
  const colorByName = new Map(parts.map((p) => [p.name, p.color]));
  for (const s of stats.slots) if (!colorByName.has(nameOf(s.jail))) colorByName.set(nameOf(s.jail), colorOf(s.jail));
  const allNames = [...colorByName.keys()];
  const names = allNames.filter((name) => !hidden.has(name));
  const columns: BarColumn[] = [...buckets].map(([key, values]) => ({
    key,
    label: weekly ? t('stats.weekOf', { date: labels.day(key) }) : labels.day(key),
    parts: names.map((name) => ({ name, value: values.get(name) ?? 0, color: colorByName.get(name) ?? OTHER_COLOR })),
  }));
  const axis = (
    <BarAxis
      labels={[columns[0], columns[Math.floor(columns.length / 2)], columns.at(-1)].map((c) =>
        c ? labels.day(c.key) : '',
      )}
    />
  );
  const legend = (
    <Legend
      items={allNames.map((name) => ({ name, color: colorByName.get(name) ?? OTHER_COLOR }))}
      hidden={hidden}
      onToggle={toggle}
    />
  );
  const title = t('stats.overTime');

  return (
    <ChartCard
      chart="time"
      title={title}
      hint={t(weekly ? 'stats.perWeekByJail' : 'stats.perDayByJail')}
      formats={TIME_FORMATS}
    >
      {(format) =>
        format === 'table' ? (
          <div className={scroll}>
            <Table columns={[t(weekly ? 'stats.week' : 'stats.day'), ...names, t('stats.total')]}>
              {[...columns].reverse().map((c) => (
                <tr key={c.key}>
                  <td className="whitespace-nowrap">{c.label}</td>
                  {c.parts.map((p) => (
                    <td key={p.name} className="font-mono text-muted">
                      {p.value}
                    </td>
                  ))}
                  <td className="font-mono">{sum(c.parts.map((p) => p.value))}</td>
                </tr>
              ))}
            </Table>
          </div>
        ) : (
          <div className="space-y-3">
            {legend}
            {format === 'lines' ? (
              <LineChart columns={columns} label={title} axis={axis} />
            ) : (
              <StackedBars columns={columns} label={title} axis={axis} />
            )}
          </div>
        )
      }
    </ChartCard>
  );
}

function Share({ stats }: { stats: BanStats }) {
  const { t, i18n } = useTranslation();
  const { parts, colorOf } = useSeries(stats);
  const total = sum(parts.map((p) => p.value));
  const pct = (value: number) => (total ? Math.round((value / total) * 100) : 0);
  return (
    <ChartCard chart="share" title={t('stats.share')} formats={SHARE_FORMATS}>
      {(format) => {
        if (format === 'segment') return <ShareBar parts={parts} />;
        if (format === 'donut')
          return (
            <div className="flex flex-wrap items-center gap-6">
              <Donut parts={parts}>
                <span className="text-2xl font-semibold">{total.toLocaleString(i18n.language)}</span>
                <span className="text-xs text-muted">{t('dashboard.bansUnit')}</span>
              </Donut>
              <Legend items={parts.map((p) => ({ name: `${p.name} (${pct(p.value)} %)`, color: p.color }))} />
            </div>
          );
        if (format === 'table')
          return (
            <Table columns={[t('jails.jail'), t('jails.banned'), t('jails.failures'), t('stats.part')]}>
              {stats.topJails.map((row) => (
                <tr key={row.jail}>
                  <td>
                    <span className="inline-flex items-center gap-1.5">
                      <Swatch color={colorOf(row.jail)} />
                      <JailWithHost name={row.jail} />
                    </span>
                  </td>
                  <td className="font-mono text-muted">{row.bans}</td>
                  <td className="font-mono text-muted">{row.failures}</td>
                  <td className="font-mono text-muted">{pct(row.bans)} %</td>
                </tr>
              ))}
            </Table>
          );
        return (
          <BarList
            empty={t('stats.empty')}
            rows={parts.map((p) => ({
              key: p.name,
              value: p.value,
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Swatch color={p.color} />
                  {p.name}
                </span>
              ),
            }))}
          />
        );
      }}
    </ChartCard>
  );
}

function When({ fold }: { fold: ReturnType<typeof foldSlots> }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const peak = fold.hours.reduce((best, h) => (h.bans > best.bans ? h : best), { hour: 0, bans: 0 });
  const summary = t('stats.peak', { label: hourLabel(peak.hour), count: peak.bans });
  const rows: Cell[][] = fold.week.map((hours, day) =>
    hours.map((value, hour) => ({ key: `${day}-${hour}`, label: `${labels.weekday(day)} ${hourLabel(hour)}`, value })),
  );
  const hourTicks = (
    <div className="grid min-w-max gap-0.5" style={{ gridTemplateColumns: '2.5rem repeat(24, minmax(10px, 1fr))' }}>
      <span />
      {fold.hours.map(({ hour }) => (
        <span key={hour} className="font-mono text-[10px] text-muted">
          {hour % 6 === 0 ? String(hour).padStart(2, '0') : ''}
        </span>
      ))}
    </div>
  );
  return (
    <ChartCard chart="when" title={t('stats.when')} hint={t('stats.whenHint')} formats={WHEN_FORMATS}>
      {(format) => {
        if (format === 'clock')
          return (
            <Clock
              hours={fold.hours.map((h) => h.bans)}
              summary={summary}
              describe={(hour) => t('stats.barValue', { label: hourLabel(hour), count: fold.hours[hour]?.bans ?? 0 })}
            />
          );
        if (format === 'table')
          return (
            <div className={scroll}>
              <Table columns={[t('stats.hour'), ...fold.week.map((_, day) => labels.weekday(day)), t('stats.total')]}>
                {fold.hours.map(({ hour, bans }) => (
                  <tr key={hour}>
                    <td className="font-mono">{hourLabel(hour)}</td>
                    {fold.week.map((hours, day) => (
                      <td key={labels.weekday(day)} className="font-mono text-muted">
                        {hours[hour]}
                      </td>
                    ))}
                    <td className="font-mono">{bans}</td>
                  </tr>
                ))}
              </Table>
            </div>
          );
        return (
          <CellGrid
            rows={rows}
            rowLabels={fold.week.map((_, day) => labels.weekday(day))}
            colLabels={hourTicks}
            summary={summary}
            describe={(cell) => t('stats.barValue', { label: cell.label, count: cell.value })}
          />
        );
      }}
    </ChartCard>
  );
}

// Bans of the last hour, pulsing on the map: the same list as the Live page's feed
const RECENT_MS = 60 * 60 * 1000;
function useRecentGeos(hostId: number) {
  const history = useQuery({
    queryKey: ['hosts', hostId, 'history', 'live'],
    queryFn: () => api.get<{ bans: LocatedBan[] }>(`${hostBase(hostId)}/history?limit=100`),
    refetchInterval: 60_000,
  });
  const since = Date.now() - RECENT_MS;
  return (history.data?.bans ?? []).filter((b) => new Date(b.bannedAt).getTime() >= since);
}

function Where({ stats, hostId }: Readonly<{ stats: BanStats; hostId: number }>) {
  const { t } = useTranslation();
  const recent = useRecentGeos(hostId);
  const located = sum(stats.countries.map((c) => c.bans));
  return (
    <ChartCard chart="where" title={t('stats.where')} formats={WHERE_FORMATS}>
      {(format) => {
        if (stats.countries.length === 0) return <p className="text-sm text-muted">{t('stats.noGeo')}</p>;

        if (format === 'table')
          return (
            <div className={scroll}>
              <Table columns={[t('geoip.country'), t('jails.banned'), t('stats.uniqueIps')]}>
                {stats.countries.map((row) => (
                  <tr key={row.country}>
                    <td>
                      <CountryLabel code={row.country} />
                    </td>
                    <td className="font-mono text-muted">{row.bans}</td>
                    <td className="font-mono text-muted">{row.ips}</td>
                  </tr>
                ))}
              </Table>
            </div>
          );
        return (
          <>
            <Suspense fallback={<Loading />}>
              <WorldMap countries={stats.countries} places={stats.places} recent={recent} />
            </Suspense>
            {located < stats.totalBans && (
              <p className="mt-2 text-xs text-muted">{t('stats.unlocated', { count: stats.totalBans - located })}</p>
            )}
          </>
        );
      }}
    </ChartCard>
  );
}

// Always the last twelve months, whatever the period above
function Year({ hostId, days, current }: { hostId: number; days: number; current?: BanStats }) {
  const { t } = useTranslation();
  const { timezone } = useCurrentUser();
  const labels = useLabels();
  // shortcut: a second stats request when the period is not a year; add a per-day route if it weighs
  const year = useQuery({
    queryKey: ['hosts', hostId, 'stats', YEAR],
    queryFn: () => api.get<{ stats: BanStats }>(`${hostBase(hostId)}/stats?days=${YEAR}`),
    refetchInterval: REFRESH_MS,
    enabled: days !== YEAR,
  });
  const stats = days === YEAR ? current : year.data?.stats;
  if (!stats) return null;
  const fold = foldSlots(stats.slots, timezone);
  const weeks = calendarWeeks(
    new Map(fold.days.map((d) => [d.date, d.bans])),
    localClock(timezone)(Date.now() / 1000).date,
  );
  const rows: Cell[][] = Array.from({ length: 7 }, (_, day) =>
    weeks.map((week) => {
      const cell = week[day];
      return cell ? { key: cell.date, label: labels.day(cell.date), value: cell.bans } : null;
    }),
  );
  const peak = fold.days.reduce((best, d) => (d.bans > best.bans ? d : best), { date: '', bans: 0 });
  const summary = peak.bans
    ? `${t('stats.yearTotal', { count: stats.totalBans })} ${t('stats.peak', { label: labels.day(peak.date), count: peak.bans })}`
    : t('stats.yearTotal', { count: 0 });
  return (
    <Card title={t('stats.year')}>
      <CellGrid
        rows={rows}
        rowLabels={rows.map((_, day) => (day % 2 === 0 ? labels.weekday(day) : ''))}
        summary={summary}
        describe={(cell) => t('stats.barValue', { label: cell.label, count: cell.value })}
      />
    </Card>
  );
}

// Bans per filter of the jails: what kind of attack, when several jails watch the same service
// Ranked horizontal bars: one filter a row, its bans and its share of the total.
// A long tail is the usual shape (one filter holds most bans), so a row never drops under a sliver
function AttackBars({ shares }: Readonly<{ shares: { filter: string; bans: number }[] }>) {
  const { i18n } = useTranslation();
  const total = sum(shares.map((s) => s.bans));
  const max = shares[0]?.bans ?? 1;
  const pct = (bans: number) =>
    ((bans / Math.max(1, total)) * 100).toLocaleString(i18n.language, {
      maximumFractionDigits: bans * 10 < total ? 1 : 0,
    });
  return (
    // Columns read top to bottom, so the ranking reads in order
    <ul className="gap-x-8 lg:columns-2">
      {shares.map(({ filter, bans }, rank) => (
        <li
          key={filter}
          className="mb-1.5 grid break-inside-avoid grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-3 text-xs"
        >
          <span className="truncate font-mono" title={filter}>
            {filter}
          </span>
          <span className="h-3 overflow-hidden rounded-sm bg-bg2">
            <span
              className="block h-full rounded-sm"
              style={{
                width: `${Math.max(1.5, (bans / max) * 100)}%`,
                background: rank === 0 ? 'var(--color-accent-strong)' : 'var(--color-accent)',
                opacity: rank === 0 ? 1 : 0.75,
              }}
            />
          </span>
          <span className="w-24 text-right font-mono">
            {bans.toLocaleString(i18n.language)} <span className="text-muted">{pct(bans)} %</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function AttackTypes({ stats, hostId }: { stats: BanStats; hostId: number }) {
  const { t } = useTranslation();
  // Same query as the Jails page; without fail2ban the jail names stand in for the filters
  const jails = useQuery({
    queryKey: ['hosts', hostId, 'jails'],
    queryFn: () => api.get<{ jails: JailRow[] }>(`${hostBase(hostId)}/jails`),
  });
  const shares = filterShares(stats.topJails, jails.data?.jails ?? []);
  if (shares.length === 0) return null;
  return (
    <Card title={t('stats.attackTypes')} help={t('stats.attackTypesHint')}>
      <AttackBars shares={shares} />
    </Card>
  );
}

// The tabs of the page: the live day, the trends over a period, who attacks and from where,
// the addresses that come back
type Tab = (typeof STATS_TABS)[number];

function HostStats({ hostId, tab, days }: Readonly<{ hostId: number; tab: 'trends' | 'attackers'; days: number }>) {
  const { t, i18n } = useTranslation();
  const { timezone } = useCurrentUser();
  const stats = useQuery({
    queryKey: ['hosts', hostId, 'stats', days],
    queryFn: () => api.get<{ stats: BanStats }>(`${hostBase(hostId)}/stats?days=${days}`),
    refetchInterval: REFRESH_MS,
  });
  // The window just before, same length, for the trend. shortcut: not for 365 days and more
  // (two years of hourly slots), add a server count if people want it there
  const withTrend = tab === 'trends' && days > 0 && days <= 90;
  const twice = useQuery({
    queryKey: ['hosts', hostId, 'stats', days * 2],
    queryFn: () => api.get<{ stats: BanStats }>(`${hostBase(hostId)}/stats?days=${days * 2}`),
    refetchInterval: REFRESH_MS,
    enabled: withTrend,
  });
  const data = stats.data?.stats;
  const now = Math.floor(Date.now() / 1000);
  const previous =
    withTrend && twice.data
      ? previousWindow(twice.data.stats.slots, now, days * 24, twice.data.stats.firstBanAt)
      : undefined;
  const fold = data && foldSlots(data.slots, timezone);

  if (!data || !fold) return <QueryStatus query={stats} />;
  if (data.totalBans === 0) return <p className="text-sm text-muted">{t('stats.empty')}</p>;
  if (tab === 'trends') {
    return (
      <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">
          <Fact
            label={previous ? t('stats.totalBansBefore', { count: previous }) : t('stats.totalBans')}
            value={data.totalBans.toLocaleString(i18n.language)}
            extra={previous === undefined ? undefined : <Trend change={trend(data.totalBans, previous)} />}
          />
          <Fact label={t('stats.uniqueIps')} value={data.uniqueIps.toLocaleString(i18n.language)} />
          <Fact label={t('stats.jailsSeen')} value={new Set(data.slots.map((s) => s.jail)).size} />
        </div>
        <OverTime stats={data} fold={fold} />
        <div className="grid gap-4 lg:grid-cols-2">
          <Share stats={data} />
          <When fold={fold} />
        </div>
        <Year hostId={hostId} days={days} current={data} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <AttackTypes stats={data} hostId={hostId} />
      <AttackedDomains hostId={hostId} days={days} />
      <Where stats={data} hostId={hostId} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('stats.topIps')}>
          <Table columns={[t('jails.ip'), t('geoip.place'), t('geoip.origin'), t('jails.banned')]}>
            {data.topIps.map((row) => (
              <tr key={row.ip}>
                <td className="font-mono text-xs">
                  <IpLink hostId={hostId} ip={row.ip} />
                </td>
                <PlaceCell ip={row.ip} code={row.geo?.country} />
                <td>
                  <IpOrigin geo={row.geo} />
                </td>
                <td className="text-muted">{row.count}</td>
              </tr>
            ))}
          </Table>
          <Link
            to="/stats/{-$tab}"
            params={{ tab: 'addresses' }}
            className="mt-3 inline-block text-sm text-accent hover:underline"
          >
            {t('stats.allAddresses')}
          </Link>
        </Card>
        <Card title={t('stats.orgs')}>
          <BarList
            empty={t('stats.noOrgs')}
            rows={data.orgs.map((o) => ({ key: o.org, value: o.bans, label: o.org }))}
          />
        </Card>
      </div>
    </div>
  );
}

export function StatsPage() {
  const { t } = useTranslation();
  const asked = useSearch({ from: '/app/stats/{-$tab}' });
  const [remembered, remember] = usePersisted<Tab>('bvr.statsTab', STATS_TABS, 'live');
  const [tab, open] = useTab('/stats', STATS_TABS, remembered);
  const setTab = (next: Tab) => {
    remember(next);
    open(next);
  };
  const critical = useNavBadges()['/stats']?.count;
  const [days, setDays] = useState(30);
  const [period, setPeriod] = useState<Period>(asked.period ?? 'week');
  const [search, setSearch] = useState('');
  // A figure of the dashboard opened while the page is up asks for its own period
  const [seen, setSeen] = useState(asked);
  if (seen.period !== asked.period || seen.level !== asked.level) {
    setSeen(asked);
    setPeriod(asked.period ?? 'week');
    setSearch('');
  }
  return (
    <HostPage icon="stats" title={t('stats.title')} intro={t('stats.intro')} global>
      {(hostId) => (
        <TabPanel
          label={t('stats.title')}
          tabs={STATS_TABS.map((id) => ({
            id,
            label: t(`stats.tabs.${id}`),
            help: t(`stats.tabs.${id}Hint`),
            badge: (id === 'addresses' && critical) || undefined,
            tone: 'danger',
          }))}
          value={tab}
          onChange={setTab}
          tools={
            <>
              {(tab === 'trends' || tab === 'attackers') && (
                <Picker
                  className="w-56"
                  aria-label={t('stats.period')}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  {PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {p === 0 ? t('stats.allTime') : t('stats.lastDays', { count: p })}
                    </option>
                  ))}
                </Picker>
              )}
              {tab === 'addresses' && (
                <AddressFilters period={period} onPeriod={setPeriod} search={search} onSearch={setSearch} />
              )}
            </>
          }
          split
        >
          {tab === 'live' && <LiveStats key={hostId} hostId={hostId} />}
          {tab === 'addresses' && (
            <div key={`${hostId}-${asked.period}-${asked.level}`} className="space-y-4">
              <HostAddresses hostId={hostId} period={period} search={search} />
            </div>
          )}
          {(tab === 'trends' || tab === 'attackers') && (
            <HostStats key={hostId} hostId={hostId} tab={tab} days={days} />
          )}
        </TabPanel>
      )}
    </HostPage>
  );
}
