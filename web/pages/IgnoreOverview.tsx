import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { IgnoreOverview as Overview } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Notice, Table } from '../components/ui.tsx';

// Every address fail2ban never bans on the instance, and whether the reader's own address is one
export function IgnoreOverview({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const overview = useQuery({
    queryKey: ['hosts', hostId, 'ignoreip'],
    queryFn: () => api.get<{ overview: Overview }>(`/hosts/${hostId}/ignoreip`),
  });
  const data = overview.data?.overview;
  const covered = data ? data.you.coveredBy.length > 0 : false;

  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-sm text-muted">{t('ignore.intro')}</p>
      <QueryStatus query={overview} />
      {data && (
        <Notice
          key={String(covered)}
          tone={covered ? 'ok' : 'warn'}
          dismiss={covered ? 'ignore.youCovered' : undefined}
        >
          {covered
            ? t('ignore.youCovered', { ip: data.you.ip, by: data.you.coveredBy.join(', ') })
            : t('ignore.youNotCovered', { ip: data.you.ip })}
        </Notice>
      )}
      {data &&
        (data.entries.length === 0 ? (
          <p className="text-sm text-muted">{t('ignore.empty')}</p>
        ) : (
          <Table columns={[t('ignore.entry'), t('ignore.jails')]}>
            {data.entries.map(({ entry, jails }) => (
              <tr key={entry}>
                <td className="font-mono text-sm">{entry}</td>
                <td>
                  {jails.length === data.jails.length ? (
                    <Badge tone="ok">{t('ignore.allJails', { count: jails.length })}</Badge>
                  ) : (
                    <span className="text-xs">{jails.join(', ')}</span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        ))}
    </div>
  );
}
