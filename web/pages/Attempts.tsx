import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { AttemptsResult } from '../../shared/logs.ts';
import { api } from '../api.ts';
import { useFormatDateTime } from '../auth.ts';
import { HostTag } from '../components/HostTag.tsx';
import { PlaceCell } from '../components/IpOrigin.tsx';
import { MachinesNotice, MachinesStatus } from '../components/Machines.tsx';
import { Badge, PanelEmpty, Table } from '../components/ui.tsx';
import { IpLink } from './JailsPage.tsx';

const REFRESH_MS = 15_000;

const gaugeColor = (ratio: number) => {
  if (ratio >= 0.8) return 'bg-danger';
  return ratio >= 0.5 ? 'bg-warn' : 'bg-accent';
};

// Failures so far against the jail's maxretry: full means banned at the next one
function Gauge({ count, max }: Readonly<{ count: number; max: number }>) {
  const ratio = max > 0 ? Math.min(1, count / max) : 0;
  const color = gaugeColor(ratio);
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 overflow-hidden rounded-full bg-bg2">
        <div className={`h-full ${color}`} style={{ width: `${ratio * 100}%` }} />
      </div>
      <span className="text-xs tabular-nums">
        {count} / {max}
      </span>
    </div>
  );
}

// Addresses fail2ban is counting now on the machines shown, closest to a ban first
export function Attempts({ hostIds }: Readonly<{ hostIds: number[] }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const several = hostIds.length > 1;
  const queries = useQueries({
    queries: hostIds.map((hostId) => ({
      queryKey: ['hosts', hostId, 'attempts'],
      queryFn: () => api.get<AttemptsResult>(`/hosts/${hostId}/attempts`),
      refetchInterval: REFRESH_MS,
    })),
  });
  const answers = hostIds.flatMap((hostId, i) => {
    const data = queries[i]?.data;
    return data ? [{ hostId, data }] : [];
  });
  const readable = answers.filter(({ data }) => data.readable);
  const rows = readable
    .flatMap(({ hostId, data }) => data.attempts.map((a) => ({ ...a, hostId, country: data.geo?.[a.ip]?.country })))
    .sort((a, b) => b.count / (b.maxretry || 1) - a.count / (a.maxretry || 1) || b.last - a.last);

  return (
    <>
      <div className="space-y-3 border-border border-b px-4 py-3 empty:hidden">
        <MachinesStatus hostIds={hostIds} queries={queries} />
        <MachinesNotice hostIds={answers.filter(({ data }) => !data.readable).map((a) => a.hostId)} several={several}>
          {t('logs.notFile')}
        </MachinesNotice>
      </div>
      {readable.length > 0 && rows.length === 0 && <PanelEmpty>{t('attempts.empty')}</PanelEmpty>}
      {rows.length > 0 && (
        <Table
          flush
          columns={[t('jails.ip'), t('geoip.place'), t('jails.jail'), t('attempts.progress'), t('attempts.last'), '']}
        >
          {rows.map((a) => (
            <tr key={`${a.hostId} ${a.jail} ${a.ip}`}>
              <td>
                <IpLink hostId={a.hostId} ip={a.ip} />
              </td>
              <PlaceCell ip={a.ip} code={a.country} />
              <td className="text-sm">
                <span className="inline-flex items-center gap-1.5">
                  {several && <HostTag hostId={a.hostId} />}
                  {a.jail}
                </span>
              </td>
              <td>
                <Gauge count={a.count} max={a.maxretry} />
              </td>
              <td className="whitespace-nowrap text-xs text-muted">{formatDate(new Date(a.last).toISOString())}</td>
              <td>
                {a.maxretry > 0 && a.count >= a.maxretry - 1 && <Badge tone="danger">{t('attempts.imminent')}</Badge>}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
