import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { AttemptsResult } from '../../shared/logs.ts';
import { api } from '../api.ts';
import { useFormatDateTime } from '../auth.ts';
import { PlaceCell } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, PanelEmpty, Table } from '../components/ui.tsx';
import { IpLink } from './JailsPage.tsx';
import { LogUnreadable } from './LogPage.tsx';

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

// Addresses fail2ban is counting now, closest to a ban first
export function Attempts({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const result = useQuery({
    queryKey: ['hosts', hostId, 'attempts'],
    queryFn: () => api.get<AttemptsResult>(`/hosts/${hostId}/attempts`),
    refetchInterval: REFRESH_MS,
  });
  const data = result.data;
  const rows = [...(data?.attempts ?? [])].sort(
    (a, b) => b.count / (b.maxretry || 1) - a.count / (a.maxretry || 1) || b.last - a.last,
  );

  return (
    <>
      <div className="space-y-3 border-border border-b px-4 py-3 empty:hidden">
        <QueryStatus query={result} />
        {data && !data.readable && <LogUnreadable path={null} />}
      </div>
      {data?.readable &&
        (rows.length === 0 ? (
          <PanelEmpty>{t('attempts.empty')}</PanelEmpty>
        ) : (
          <Table
            flush
            columns={[t('jails.ip'), t('geoip.place'), t('jails.jail'), t('attempts.progress'), t('attempts.last'), '']}
          >
            {rows.map((a) => (
              <tr key={`${a.jail} ${a.ip}`}>
                <td>
                  <IpLink hostId={hostId} ip={a.ip} />
                </td>
                <PlaceCell ip={a.ip} code={data.geo?.[a.ip]?.country} />
                <td className="text-sm">{a.jail}</td>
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
        ))}
    </>
  );
}
