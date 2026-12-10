import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { DomainStats } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { hostBase } from '../hosts.ts';
import { JailWithHost } from './HostTag.tsx';
import { Card, Table } from './ui.tsx';

// The sites the bans were about, read locally from the log lines fail2ban keeps with each ban
export function AttackedDomains({ hostId, days }: Readonly<{ hostId: number; days: number }>) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['hosts', hostId, 'domains', days],
    queryFn: () => api.get<{ stats: DomainStats }>(`${hostBase(hostId)}/domains?days=${days}`),
    refetchInterval: 60_000,
  });
  const data = query.data?.stats;
  if (!data) return null;
  const max = Math.max(1, ...data.domains.map((d) => d.bans));
  return (
    <Card title={t('domains.title')}>
      <p className="mb-3 text-xs text-muted">{t('domains.hint')}</p>
      {data.unread > 0 && <p className="mb-3 text-xs text-warn">{t('domains.unread', { count: data.unread })}</p>}
      {data.domains.length === 0 ? (
        <p className="text-sm text-muted">{t('domains.none')}</p>
      ) : (
        <Table
          columns={[t('domains.domain'), t('domains.bans'), t('domains.ips'), t('domains.jails'), t('domains.paths')]}
        >
          {data.domains.map((d) => (
            <tr key={d.domain}>
              <td className="relative min-w-48">
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1 left-0 rounded bg-danger/15"
                  style={{ width: `${(d.bans / max) * 100}%` }}
                />
                <span className="relative font-mono text-xs font-semibold">{d.domain}</span>
              </td>
              <td className="font-mono text-xs">{d.bans}</td>
              <td className="font-mono text-xs text-muted">{d.ips}</td>
              <td className="text-xs">
                <span className="flex flex-wrap gap-x-2">
                  {d.jails.map((j) => (
                    <JailWithHost key={j} name={j} />
                  ))}
                </span>
              </td>
              <td className="max-w-72 text-xs text-muted">
                {d.paths.map((p) => (
                  <span key={p.path} className="block truncate font-mono" title={p.path}>
                    {p.path} <span className="text-[10px]">×{p.bans}</span>
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
