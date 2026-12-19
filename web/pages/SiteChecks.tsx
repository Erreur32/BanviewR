import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SiteChecksResult } from '../../shared/siteChecks.ts';
import { api } from '../api.ts';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Card, Notice, SelectField, Table } from '../components/ui.tsx';
import { hostsQuery } from '../hosts.ts';

const TONES = { masked: 'danger', partial: 'warn', ok: 'ok', few: 'neutral' } as const;
const FIX_NGINX = `real_ip_header CF-Connecting-IP;
# one line per range of https://www.cloudflare.com/ips/
set_real_ip_from 173.245.48.0/20;`;

// Site by site, whether the web server logs its visitors' address or Cloudflare's
export function SiteChecksCard() {
  const { t } = useTranslation();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const [chosen, setChosen] = useState<number | null>(null);
  const hostId = chosen ?? hosts[0]?.id ?? null;
  const result = useQuery({
    queryKey: ['hosts', hostId, 'site-checks'],
    queryFn: () => api.get<{ checks: SiteChecksResult }>(`/hosts/${hostId}/site-checks`),
    enabled: hostId !== null,
    staleTime: 60_000,
  });
  const data = result.data?.checks;
  const wrong =
    data !== undefined &&
    (data.cloudflareBans.length > 0 || data.sites.some((s) => s.state === 'masked' || s.state === 'partial'));

  return (
    <Card title={t('siteChecks.title')}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t('siteChecks.intro')}</p>
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label={t('nav.instance')}
            value={hostId ?? ''}
            onChange={(e) => setChosen(Number(e.target.value))}
          >
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </SelectField>
          <Button className="mb-4" variant="secondary" onClick={() => result.refetch()} disabled={result.isFetching}>
            {t('siteChecks.again')}
          </Button>
        </div>
        {hostId !== null && <QueryStatus query={result} label={t('siteChecks.running')} />}
        {data && (
          <>
            {data.cloudflareBans.map(({ jail, bans }) => (
              <Notice key={jail}>{t('siteChecks.banned', { jail, count: bans })}</Notice>
            ))}
            {data.unreadable > 0 && <Notice>{t('siteChecks.unreadable', { count: data.unreadable })}</Notice>}
            {data.sites.length === 0 ? (
              <p className="text-sm text-muted">{t('siteChecks.none')}</p>
            ) : (
              <Table columns={[t('siteChecks.site'), t('siteChecks.result'), t('siteChecks.requests')]}>
                {data.sites.map((s) => (
                  <tr key={s.site}>
                    <td>
                      {s.site}
                      {!s.named && <span className="ml-2 text-xs text-muted">{t('siteChecks.file')}</span>}
                    </td>
                    <td>
                      <Badge tone={TONES[s.state]}>{t(`siteChecks.state.${s.state}`)}</Badge>
                    </td>
                    <td className="text-muted">
                      {t('siteChecks.counts', { lines: s.lines, cloudflare: s.cloudflare })}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
            {wrong && (
              <div className="space-y-2 text-sm">
                <p>{t('siteChecks.fix')}</p>
                <pre className="overflow-x-auto rounded bg-bg2 px-2 py-1 font-mono text-xs">{FIX_NGINX}</pre>
                <p className="text-muted">{t('siteChecks.fixOthers')}</p>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
