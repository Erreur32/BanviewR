import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SAFE_RANGES } from '../../shared/safeRanges.ts';
import type { SiteChecksResult } from '../../shared/siteChecks.ts';
import { api } from '../api.ts';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Card, Notice, Segmented, SelectField, Table } from '../components/ui.tsx';
import { hostsQuery } from '../hosts.ts';

const TONES = { masked: 'danger', partial: 'warn', ok: 'ok', few: 'neutral' } as const;

// What to paste in each server: the visitor's address taken from Cloudflare's header, believed only
// when the request comes from one of Cloudflare's own ranges
const SERVERS = ['npm', 'nginx', 'apache'] as const;
type Server = (typeof SERVERS)[number];
const RANGES = SAFE_RANGES.cloudflare.ranges;
const nginxFix = (comment: string) =>
  ['real_ip_header CF-Connecting-IP;', '', `# ${comment}`, ...RANGES.map((r) => `set_real_ip_from ${r};`)].join('\n');
const apacheFix = (comment: string) =>
  ['RemoteIPHeader CF-Connecting-IP', '', `# ${comment}`, ...RANGES.map((r) => `RemoteIPTrustedProxy ${r}`)].join('\n');

function FixCard() {
  const { t } = useTranslation();
  const [server, setServer] = useState<Server>('npm');
  const comment = t('siteChecks.fix.comment');
  return (
    <section className="space-y-3 rounded-md border border-accent/40 bg-accent/5 p-4 text-sm">
      <h3 className="font-semibold">{t('siteChecks.fix.title')}</h3>
      <p className="text-muted">{t('siteChecks.fix.text')}</p>
      <Segmented
        label={t('siteChecks.fix.server')}
        options={SERVERS.map((value) => ({ value, label: t(`siteChecks.fix.servers.${value}`) }))}
        value={server}
        onChange={setServer}
      />
      <p>{t(`siteChecks.fix.where.${server}`)}</p>
      <CodeBlock
        label={server === 'apache' ? 'Apache' : 'nginx'}
        code={server === 'apache' ? apacheFix(comment) : nginxFix(comment)}
      />
      <p className="text-muted">{t('siteChecks.fix.after')}</p>
    </section>
  );
}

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
            {wrong && <FixCard />}
          </>
        )}
      </div>
    </Card>
  );
}
