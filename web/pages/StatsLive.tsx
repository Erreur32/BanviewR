import { useTranslation } from 'react-i18next';
import { useFormatDateTime } from '../auth.ts';
import { BarAxis, BarList, Donut, Legend, Spark, StackedBars, Swatch, sum } from '../components/charts.tsx';
import { JailWithHost } from '../components/HostTag.tsx';
import { IpOrigin } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Trend } from '../components/Trend.tsx';
import { Notice } from '../components/ui.tsx';
import { ALL_HOSTS } from '../hosts.ts';
import { bansByInstance } from '../stats.ts';
import { axisOf, type HostData, Panel, SeverityBand, useCharts, useHostData } from './DashboardPage.tsx';
import { formatDuration, IpLink } from './JailsPage.tsx';

// The last 24 hours of one instance or of all of them, refreshed every minute: what the dashboard's
// full mode showed before it moved here
function LiveGrid({ hostId, data }: Readonly<{ hostId: number; data: HostData }>) {
  const { t, i18n } = useTranslation();
  const formatDate = useFormatDateTime();
  const { hours, jailParts } = useCharts(data);
  const stats = data.stats;
  const n = (value: number | undefined) => (value === undefined ? '-' : value.toLocaleString(i18n.language));
  const kpis = [
    { label: t('dashboard.kpi.bans'), value: n(stats?.totalBans), extra: <Trend change={data.change} /> },
    { label: t('dashboard.kpi.ips'), value: n(stats?.uniqueIps) },
    { label: t('dashboard.kpi.active'), value: n(data.active?.length) },
    { label: t('dashboard.kpi.recidivists'), value: n(stats && data.threats.length) },
    { label: t('dashboard.kpi.failures'), value: n(stats && sum(stats.topJails.map((j) => j.failures))) },
    { label: t('dashboard.kpi.countries'), value: n(stats?.countries.length) },
  ];
  const perInstance = hostId === ALL_HOSTS ? bansByInstance(stats?.topJails ?? []) : [];

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 lg:col-span-12 lg:grid-cols-6">
        {kpis.map((kpi, i) => (
          <div key={kpi.label} className="flex flex-col gap-1.5 bg-bg1 px-4 py-3">
            <span className="text-xs uppercase tracking-wider text-muted">{kpi.label}</span>
            <span className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">{kpi.value}</span>
              {kpi.extra}
            </span>
            {i === 0 && <Spark values={hours.map((c) => ({ key: c.key, value: sum(c.parts.map((p) => p.value)) }))} />}
          </div>
        ))}
      </div>

      <div className="lg:col-span-12">
        <SeverityBand levels={data.levels} />
      </div>

      <Panel title={t('dashboard.perHour')} className="lg:col-span-8">
        <div className="mb-3">
          <Legend items={jailParts.map((p) => ({ name: p.name, color: p.color }))} />
        </div>
        <StackedBars columns={hours} label={t('dashboard.perHour')} axis={<BarAxis labels={axisOf(hours)} />} />
      </Panel>

      <Panel title={t('dashboard.byJail')} className="lg:col-span-4">
        <div className="flex flex-wrap items-center gap-5">
          <Donut parts={jailParts}>
            <span className="text-3xl font-bold">{n(stats?.totalBans)}</span>
            <span className="text-xs uppercase tracking-wider text-muted">{t('dashboard.bansUnit')}</span>
          </Donut>
          <ul className="min-w-0 space-y-2 text-xs">
            {jailParts.map((p) => (
              <li key={p.name}>
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <Swatch color={p.color} />
                  {p.name}
                </span>
                <span className="block pl-4 text-muted">
                  {p.value} · {stats?.totalBans ? Math.round((p.value / stats.totalBans) * 100) : 0} %
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Panel>

      {perInstance.length > 0 && (
        <Panel title={t('stats.tabs.perInstance')} hint={t('dashboard.simple.last24h')} className="lg:col-span-4">
          <BarList
            empty={t('dashboard.empty')}
            rows={perInstance.map((h) => ({
              key: h.name,
              value: h.bans,
              label: <span className="font-mono">{h.name}</span>,
            }))}
          />
        </Panel>
      )}

      <Panel
        title={t('dashboard.feed')}
        hint={t('dashboard.feedHint')}
        className={perInstance.length > 0 ? 'lg:col-span-8' : 'lg:col-span-12'}
      >
        {data.history?.length === 0 && <p className="text-sm text-muted">{t('dashboard.empty')}</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <tbody>
              {data.history?.map((ban) => (
                <tr key={`${ban.ip}-${ban.bannedAt}`} className="border-border border-t first:border-t-0">
                  <td className="whitespace-nowrap py-1.5 pr-3 font-mono text-xs text-muted">
                    {formatDate(ban.bannedAt)}
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-xs">
                    <IpLink hostId={hostId} ip={ban.ip} />
                  </td>
                  <td className="py-1.5 pr-3">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                      <Swatch color={data.colorOf(ban.jail)} />
                      <JailWithHost name={ban.jail} />
                    </span>
                  </td>
                  <td className="py-1.5 pr-3">
                    <IpOrigin geo={ban.geo} safe={ban.safe} />
                  </td>
                  <td className="whitespace-nowrap py-1.5 text-right text-xs text-muted">
                    {formatDuration(t, ban.bantime)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function LiveStats({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const data = useHostData(hostId, true);
  return (
    <div className="space-y-4">
      <QueryStatus query={data.status} />
      {data.unreachable.length > 0 && (
        <Notice tone="danger">
          {t('dashboard.partial', { names: data.unreachable.map((h) => h.name).join(', ') })}
        </Notice>
      )}
      <LiveGrid hostId={hostId} data={data} />
    </div>
  );
}
