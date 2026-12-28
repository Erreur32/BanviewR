import { useQueries } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SAFE_RANGES } from '../../shared/safeRanges.ts';
import type { SiteChecksResult } from '../../shared/siteChecks.ts';
import { api } from '../api.ts';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { MachineTabs, useHost } from '../components/HostSwitch.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Card, Intro, Modal, Notice, Segmented, Table } from '../components/ui.tsx';
import { ALL_HOSTS } from '../hosts.ts';

const faults = ({ sites }: SiteChecksResult) =>
  sites.filter((s) => s.state === 'masked' || s.state === 'partial').length;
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
      <Intro>{t('siteChecks.fix.text')}</Intro>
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
  const { list: hosts, hostId: current } = useHost();
  // The instance a warning of the dashboard is about
  const { check } = useSearch({ strict: false });
  const [chosen, setChosen] = useState<number | null>(check ?? null);
  const hostId = chosen ?? (current === ALL_HOSTS ? hosts[0]?.id : current);
  // The machine of the menu alone, or a tab for each, which says where something is wrong
  const tabs = hosts.length > 1 && (current === ALL_HOSTS || hostId !== current);
  const results = useQueries({
    queries: hosts.map((h) => ({
      queryKey: ['hosts', h.id, 'site-checks'],
      queryFn: () => api.get<{ checks: SiteChecksResult }>(`/hosts/${h.id}/site-checks`),
      enabled: tabs || h.id === hostId,
      staleTime: 60_000,
    })),
  });
  const resultOf = (id: number | undefined) => results[hosts.findIndex((h) => h.id === id)];
  const result = resultOf(hostId);
  const data = result?.data?.checks;
  const noteOf = (id: number) => {
    const { data: read, error } = resultOf(id) ?? {};
    if (error) return <span className="text-danger">{t('siteChecks.tab.error')}</span>;
    if (!read) return '…';
    const count = faults(read.checks);
    if (count > 0) return <span className="text-warn">{t('siteChecks.toFix', { count })}</span>;
    return read.checks.sites.length === 0 ? t('siteChecks.tab.none') : t('siteChecks.tab.ok');
  };
  const card = useRef<HTMLDivElement>(null);
  const linked = check !== undefined && data !== undefined;
  useEffect(() => {
    if (linked) card.current?.scrollIntoView({ block: 'start' });
  }, [linked]);
  const toFix = data ? faults(data) : 0;
  const wrong = toFix > 0 || (data?.cloudflareBans.length ?? 0) > 0;
  const [fixing, setFixing] = useState(false);
  const [all, setAll] = useState(false);
  // The server puts the faults first: only them, until the whole list is asked for
  const shown = all ? data?.sites : data?.sites.slice(0, toFix);

  return (
    <Card title={t('siteChecks.title')}>
      <div ref={card} className="scroll-mt-24 space-y-3">
        {(wrong || all) && <Intro>{t('siteChecks.intro')}</Intro>}
        {tabs && <MachineTabs list={hosts} value={hostId} onChange={setChosen} note={noteOf} />}
        {result && <QueryStatus query={result} label={t('siteChecks.running')} />}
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
            {data.sites.length === 0 && <p className="text-sm text-muted">{t('siteChecks.none')}</p>}
            {shown && shown.length > 0 && (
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
            <div className="flex flex-wrap gap-2">
              {data.sites.length > toFix && (
                <Button size="sm" variant="secondary" onClick={() => setAll(!all)}>
                  {t(all ? 'siteChecks.showLess' : 'siteChecks.showAll', { count: data.sites.length })}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => result?.refetch()} disabled={result?.isFetching}>
                {t('siteChecks.again')}
              </Button>
            </div>
          </>
        )}
      </div>
      <Modal open={fixing} title={t('siteChecks.fix.title')} size="xl" onClose={() => setFixing(false)}>
        <Fix />
      </Modal>
    </Card>
  );
}
