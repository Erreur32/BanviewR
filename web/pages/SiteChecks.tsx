import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SAFE_RANGES } from '../../shared/safeRanges.ts';
import type { SiteChecksResult } from '../../shared/siteChecks.ts';
import { api } from '../api.ts';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Card, Modal, Notice, Segmented, SelectField, Table } from '../components/ui.tsx';
import { hostsQuery } from '../hosts.ts';

const SHOWN = 8;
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

function Fix() {
  const { t } = useTranslation();
  const [server, setServer] = useState<Server>('npm');
  const comment = t('siteChecks.fix.comment');
  return (
    <div className="space-y-3 text-sm">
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
    </div>
  );
}

// Site by site, whether the web server logs its visitors' address or Cloudflare's
export function SiteChecksCard() {
  const { t } = useTranslation();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  // The instance a warning of the dashboard is about
  const { check } = useSearch({ strict: false });
  const [chosen, setChosen] = useState<number | null>(check ?? null);
  const hostId = chosen ?? hosts[0]?.id ?? null;
  const result = useQuery({
    queryKey: ['hosts', hostId, 'site-checks'],
    queryFn: () => api.get<{ checks: SiteChecksResult }>(`/hosts/${hostId}/site-checks`),
    enabled: hostId !== null,
    staleTime: 60_000,
  });
  const data = result.data?.checks;
  const card = useRef<HTMLDivElement>(null);
  const linked = check !== undefined && data !== undefined;
  useEffect(() => {
    if (linked) card.current?.scrollIntoView({ block: 'start' });
  }, [linked]);
  const toFix = data?.sites.filter((s) => s.state === 'masked' || s.state === 'partial').length ?? 0;
  const wrong = toFix > 0 || (data?.cloudflareBans.length ?? 0) > 0;
  const [fixing, setFixing] = useState(false);
  const [all, setAll] = useState(false);
  // The server puts the faults first: they are never among the rows left out
  const shown = all ? data?.sites : data?.sites.slice(0, Math.max(SHOWN, toFix));

  return (
    <Card title={t('siteChecks.title')}>
      <div ref={card} className="scroll-mt-24 space-y-3">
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
            {(wrong || data.sites.some((s) => s.state === 'ok')) && (
              <div className="flex flex-wrap items-center gap-3">
                {toFix > 0 ? (
                  <Badge tone="warn">{t('siteChecks.toFix', { count: toFix })}</Badge>
                ) : (
                  <Badge tone="ok">{t('siteChecks.allGood')}</Badge>
                )}
                {wrong && (
                  <Button size="sm" onClick={() => setFixing(true)}>
                    {t('siteChecks.fix.title')}
                  </Button>
                )}
              </div>
            )}
            {data.cloudflareBans.map(({ jail, bans }) => (
              <Notice key={jail}>{t('siteChecks.banned', { jail, count: bans })}</Notice>
            ))}
            {data.unreadable > 0 && <Notice>{t('siteChecks.unreadable', { count: data.unreadable })}</Notice>}
            {data.sites.length === 0 ? (
              <p className="text-sm text-muted">{t('siteChecks.none')}</p>
            ) : (
              <Table columns={[t('siteChecks.site'), t('siteChecks.result'), t('siteChecks.requests')]}>
                {shown?.map((s) => (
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
            {data.sites.length > Math.max(SHOWN, toFix) && (
              <Button size="sm" variant="secondary" onClick={() => setAll(!all)}>
                {t(all ? 'siteChecks.showLess' : 'siteChecks.showAll', { count: data.sites.length })}
              </Button>
            )}
          </>
        )}
      </div>
      <Modal open={fixing} title={t('siteChecks.fix.title')} size="xl" onClose={() => setFixing(false)}>
        <Fix />
      </Modal>
    </Card>
  );
}
