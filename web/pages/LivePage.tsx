import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocatedBan } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { useCurrentUser, useFormatDateTime } from '../auth.ts';
import { BanTarget } from '../components/BanTarget.tsx';
import { BarAxis, StackedBars, Swatch } from '../components/charts.tsx';
import { HostPage } from '../components/HostSwitch.tsx';
import { JailWithHost } from '../components/HostTag.tsx';
import { IpOrigin, PlaceCell } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { FigureRow, MainFigure, STAT_CHART_HEIGHT, StatFrame } from '../components/StatFrame.tsx';
import { Button, Card, HelpTitle, Table } from '../components/ui.tsx';
import { hostBase } from '../hosts.ts';
import { useJailColors } from '../jailColors.ts';
import { banKey, mergeFeed, minuteColumns, minuteKey } from '../live.ts';
import { jailsTab } from './DashboardPage.tsx';
import { bansKey, formatDuration, IpLink } from './JailsPage.tsx';

// Running bans come from fail2ban itself, the history from the local copy synced once a minute
const ACTIVE_MS = 5000;
const HISTORY_MS = 15_000;
const FEED = 100;
const MINUTES = 60;

// The minutes of the feed rows on screen: lit on the chart as the list scrolls
// rows: the keys of the rows shown, so new rows are watched too
function useMinutesInView(box: React.RefObject<HTMLDivElement | null>, rows: string) {
  const [minutes, setMinutes] = useState<string[]>([]);
  useEffect(() => {
    const root = box.current;
    if (!root || !rows || typeof IntersectionObserver === 'undefined') return;
    const seen = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) seen.add(entry.target);
        else seen.delete(entry.target);
      }
      const keys = [...seen].map((el) => (el as HTMLElement).dataset.minute ?? '');
      setMinutes((before) => {
        const next = [...new Set(keys)].sort((a, b) => a.localeCompare(b));
        return next.join() === before.join() ? before : next;
      });
    });
    for (const row of root.querySelectorAll('tr[data-minute]')) observer.observe(row);
    return () => observer.disconnect();
  }, [box, rows]);
  return minutes;
}

function HostLive({ hostId }: { hostId: number }) {
  const { t, i18n } = useTranslation();
  const { timezone } = useCurrentUser();
  const formatDate = useFormatDateTime();
  const [paused, setPaused] = useState(false);
  // Bans already there when the page opened are not flagged as new
  const [openedAt] = useState(() => new Date().toISOString());
  const active = useQuery({
    queryKey: bansKey(hostId),
    queryFn: () => api.get<{ bans: LocatedBan[] }>(`${hostBase(hostId)}/bans`),
    refetchInterval: paused ? false : ACTIVE_MS,
  });
  const history = useQuery({
    queryKey: ['hosts', hostId, 'history', 'live'],
    queryFn: () => api.get<{ bans: LocatedBan[] }>(`${hostBase(hostId)}/history?limit=${FEED}`),
    refetchInterval: paused ? false : HISTORY_MS,
  });
  const feed = mergeFeed(active.data?.bans ?? [], history.data?.bans ?? []).slice(0, FEED);
  const colorOf = useJailColors(feed.map((b) => b.jail));
  const minute = new Intl.DateTimeFormat(i18n.language, {
    timeZone: timezone === 'browser' ? undefined : timezone,
    hour: '2-digit',
    minute: '2-digit',
  });
  const columns = minuteColumns(feed, {
    now: Date.now() / 1000,
    minutes: MINUTES,
    colorOf,
    label: (at) => minute.format(at * 1000),
  });
  // A: a click on a minute keeps its bans in the list; B: the rows on screen light their minutes
  const [picked, setPicked] = useState<string | null>(null);
  const shownFeed = picked ? feed.filter((b) => minuteKey(b.bannedAt) === picked) : feed;
  const list = useRef<HTMLDivElement>(null);
  const inView = useMinutesInView(list, shownFeed.map(banKey).join());
  const lastHour = columns.reduce((total, c) => total + c.parts.reduce((s, p) => s + p.value, 0), 0);
  const jailsHit = new Set(columns.flatMap((c) => c.parts.map((p) => p.name))).size;
  const last = feed[0];
  const error = active.error ?? history.error;

  return (
    <>
      <QueryStatus
        query={{ error, isPending: active.isPending, isFetching: active.isFetching || history.isFetching }}
      />

      <StatFrame
        chart={
          <>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
              <MainFigure value={lastHour} label={t('live.lastHour')} />
              <h2 className="text-muted text-xs">
                <HelpTitle help={t('live.chartHint')}>{t('live.perMinute')}</HelpTitle>
              </h2>
            </div>
            {/* No legend: the list below names each colour, and so does the tooltip */}
            <StackedBars
              columns={columns}
              height={STAT_CHART_HEIGHT}
              label={t('live.perMinute')}
              selected={picked}
              marked={picked ? [] : inView}
              onSelect={setPicked}
              axis={<BarAxis labels={[columns[0]?.label ?? '', columns.at(-1)?.label ?? '']} />}
            />
          </>
        }
        heading={
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-sm">
              <span
                aria-hidden="true"
                className={`size-2.5 shrink-0 rounded-full ${paused ? 'bg-muted' : 'animate-pulse bg-ok'}`}
              />
              {paused ? t('live.paused') : t('live.running')}
            </span>
            <Button size="sm" variant="secondary" onClick={() => setPaused(!paused)}>
              {paused ? t('live.resume') : t('live.pause')}
            </Button>
          </div>
        }
      >
        <FigureRow link={jailsTab('bans')} label={t('live.bannedNow')} value={active.data?.bans.length ?? '-'} />
        <FigureRow label={t('live.jailsHit')} value={jailsHit} />
        <FigureRow
          label={t('live.lastBan')}
          value={
            last ? (
              <span className="flex flex-col font-normal text-sm">
                <span className="font-mono">
                  <IpLink hostId={hostId} ip={last.ip} />
                </span>
                <span className="text-muted text-xs">{formatDate(last.bannedAt)}</span>
              </span>
            ) : (
              '-'
            )
          }
        />
      </StatFrame>

      <div className="space-y-2">
        <h2 className="text-base font-semibold">
          <HelpTitle help={t('live.feedHint')}>{t('live.feed')}</HelpTitle>
        </h2>
        {picked && (
          <p className="flex items-center gap-2 text-sm">
            {t('live.minuteFilter', {
              minute: columns.find((c) => c.key === picked)?.label ?? '',
              count: shownFeed.length,
            })}
            <Button size="sm" variant="secondary" onClick={() => setPicked(null)}>
              {t('live.showAll')}
            </Button>
          </p>
        )}
        {shownFeed.length === 0 ? (
          <Card>
            <p className="text-sm text-muted">{t('live.empty')}</p>
          </Card>
        ) : (
          <div ref={list}>
            <Table
              columns={[
                t('live.when'),
                t('jails.jail'),
                t('jails.ip'),
                t('geoip.place'),
                t('geoip.origin'),
                t('domains.target'),
                t('jails.bantime'),
                t('live.state'),
              ]}
            >
              {shownFeed.map((ban) => (
                <tr
                  key={banKey(ban)}
                  data-minute={minuteKey(ban.bannedAt)}
                  className={ban.bannedAt > openedAt ? 'bg-accent/10' : ''}
                >
                  <td className="whitespace-nowrap text-xs">
                    {formatDate(ban.bannedAt)}
                    {ban.bannedAt > openedAt && (
                      <span className="ml-2 rounded bg-accent/25 px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                        {t('live.new')}
                      </span>
                    )}
                  </td>
                  <td>
                    <span className="inline-flex items-center gap-1.5">
                      <Swatch color={colorOf(ban.jail)} />
                      <JailWithHost name={ban.jail} />
                    </span>
                  </td>
                  <td className="font-mono text-xs">
                    <IpLink hostId={hostId} ip={ban.ip} />
                  </td>
                  <PlaceCell ip={ban.ip} code={ban.geo?.country} />
                  <td>
                    <IpOrigin geo={ban.geo} safe={ban.safe} />
                  </td>
                  <td className="max-w-72">
                    <BanTarget domain={ban.domain} path={ban.path} className="block" />
                  </td>
                  <td className="whitespace-nowrap text-xs text-muted">{formatDuration(t, ban.bantime)}</td>
                  <td className="text-xs">
                    {ban.active ? (
                      <span className="text-danger">{t('live.active')}</span>
                    ) : (
                      <span className="text-muted">{t('live.ended')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </div>
    </>
  );
}

export function LivePage() {
  const { t } = useTranslation();
  return (
    <HostPage icon="live" title={t('live.title')} intro={t('live.intro')} global>
      {(hostId) => <HostLive key={hostId} hostId={hostId} />}
    </HostPage>
  );
}
