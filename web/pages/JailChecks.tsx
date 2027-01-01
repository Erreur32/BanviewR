import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { JailCheck, JailChecksResult, StaleConfig } from '../../shared/jailChecks.ts';
import { api } from '../api.ts';
import { useFormatDateTime } from '../auth.ts';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Intro, Notice } from '../components/ui.tsx';
import { hostsQuery } from '../hosts.ts';
import { pagePath } from '../linkSearch.ts';
import { staleCommands } from '../staleFilter.ts';

const TONES = {
  ok: 'ok',
  quiet: 'neutral',
  blind: 'warn',
  noSource: 'warn',
  unknown: 'neutral',
  filterError: 'danger',
} as const;

const fixBox = 'mt-1 overflow-x-auto rounded bg-bg2 px-2 py-1 font-mono text-xs whitespace-pre-wrap';

// A log out of reach: with Docker, its folder is not mounted (/var/log is by default); else it is gone
function NoSourceFix({ file }: Readonly<{ file: string }>) {
  const { t } = useTranslation();
  const folder = file.slice(0, file.lastIndexOf('/'));
  const mounted = !folder || folder === '/var/log' || folder.startsWith('/var/log/');
  return (
    <>
      {!mounted && (
        <>
          <p className="mt-1 text-sm">{t('jailChecks.noSourceDocker')}</p>
          <pre className={fixBox}>{`- ${folder}:${folder}:ro`}</pre>
        </>
      )}
      <p className="mt-1 text-sm">{t('jailChecks.noSourceGone')}</p>
    </>
  );
}

function JailRow({ check }: Readonly<{ check: JailCheck }>) {
  const { t } = useTranslation();
  const params = { ...check, detail: check.detail ?? '', source: t(`jailChecks.source.${check.source}`) };
  return (
    <li className="border-b border-border pb-2 last:border-0">
      <p className="text-sm">
        <Badge tone={TONES[check.state]}>{t(`jailChecks.state.${check.state}`)}</Badge>{' '}
        <span className="font-medium">{check.jail}</span>
      </p>
      <p className="mt-1 text-sm text-muted">{t(`jailChecks.text.${check.state}`, params)}</p>
      {check.state === 'noSource' && check.detail && <NoSourceFix file={check.detail} />}
      {check.hint && (
        <>
          <p className="mt-1 text-sm">{t(`jailChecks.hint.${check.hint}`)}</p>
          <pre className={fixBox}>{t(`jailChecks.fix.${check.hint}`, { jail: check.jail })}</pre>
        </>
      )}
    </li>
  );
}

const STEPS = ['compare', 'replace', 'reload', 'undo'] as const;
const ORIGIN_TONES = { stock: 'ok', own: 'warn', unknown: 'neutral' } as const;

// One kept filter: whether something of the user's would be lost, then the steps, one line each
function StaleFilter({ stale, host }: Readonly<{ stale: StaleConfig; host: string }>) {
  const { t } = useTranslation();
  const { state, version, own } = stale.origin ?? { state: 'unknown', version: null, own: [] };
  const commands = staleCommands(stale);
  const name = stale.file.slice(stale.file.lastIndexOf('/') + 1);
  return (
    <details className="rounded border border-border p-2">
      <summary className="cursor-pointer text-sm">
        <span className="font-mono">{name}</span>{' '}
        <Badge tone={ORIGIN_TONES[state]}>{t(`jailChecks.origin.${state}`, { count: own.length })}</Badge>
      </summary>
      <div className="mt-2 space-y-2">
        <p className="text-sm text-muted">
          {t(`jailChecks.originText.${state}`, {
            names: own.join(', '),
            local: name.replace(/\.conf$/, '.local'),
          })}
          {state === 'stock' && version && ` ${t('jailChecks.originVersion', { version })}`}
        </p>
        {name === 'sshd.conf' && (
          <Notice>
            {t('jailChecks.sshdFirst')}{' '}
            <Link to={pagePath('/allowlist')} className="text-accent hover:underline">
              {t('nav.allowlist')}
            </Link>
          </Notice>
        )}
        {commands
          ? STEPS.map((step) => (
              <div key={step}>
                <p className="mb-1 text-sm">{t(`jailChecks.steps.${step}`)}</p>
                <CodeBlock code={commands[step]} label={host} />
              </div>
            ))
          : t('jailChecks.oddName')}
      </div>
    </details>
  );
}

// Files a package left next to the kept ones: a running jail's filter is worth a look (it can make
// the jail blind), the rest only said, folded
function StaleFiles({
  files,
  variant,
  host,
}: Readonly<{ files: StaleConfig[]; variant: 'used' | 'other'; host: string }>) {
  const { t } = useTranslation();
  if (files.length === 0) return null;
  if (variant === 'other')
    return (
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">{t('jailChecks.stale.other', { count: files.length })}</summary>
        <p className="mt-1 text-muted">{t('jailChecks.stale.otherText')}</p>
        <pre className={fixBox}>
          {files.map((f) => `diff -u /etc/fail2ban/${f.file} /etc/fail2ban/${f.packaged}`).join('\n')}
        </pre>
      </details>
    );
  return (
    <div className="space-y-2 rounded border border-warn/40 p-2">
      <p className="text-sm">
        <Badge tone="warn">{t('jailChecks.stale.badge')}</Badge>{' '}
        <span className="font-medium">{t('jailChecks.stale.title')}</span>
      </p>
      <p className="text-sm text-muted">{t('jailChecks.stale.text', { count: files.length })}</p>
      <p className="text-sm">{t('jailChecks.stale.where', { host })}</p>
      {files.map((f) => (
        <StaleFilter key={f.file} stale={f} host={host} />
      ))}
    </div>
  );
}

// Whether each jail sees what it is meant to catch, and config files a package left behind
export function JailChecksSection({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const host = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId)?.name ?? '';
  // "Check again" skips the result the server keeps for a few minutes
  const fresh = useRef(false);
  const result = useQuery({
    queryKey: ['hosts', hostId, 'jail-checks'],
    queryFn: () => {
      const query = fresh.current ? '?fresh=1' : '';
      fresh.current = false;
      return api.get<{ checks: JailChecksResult }>(`/hosts/${hostId}/jail-checks${query}`);
    },
  });
  const again = () => {
    fresh.current = true;
    void result.refetch();
  };
  const data = result.data?.checks;
  // Problems first, then the rest in fail2ban's order
  const order = ['blind', 'filterError', 'noSource', 'unknown', 'quiet', 'ok'];
  const jails = data ? [...data.jails].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)) : [];

  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="font-medium">{t('jailChecks.title')}</h3>
      <Intro>{t('jailChecks.intro')}</Intro>
      <QueryStatus query={result} label={t('jailChecks.running')} />
      {data && (
        <>
          <StaleFiles files={data.stale.filter((f) => f.used)} variant="used" host={host} />
          <StaleFiles files={data.stale.filter((f) => !f.used)} variant="other" host={host} />
          {jails.length === 0 ? (
            <p className="text-sm text-muted">{t('jailChecks.none')}</p>
          ) : (
            <ul className="space-y-2">
              {jails.map((check) => (
                <JailRow key={check.jail} check={check} />
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {t('jailChecks.checkedAt', { date: formatDateTime(data.checkedAt) })}
            </span>
            <Button variant="secondary" size="sm" onClick={again} disabled={result.isFetching}>
              {t('jailChecks.again')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
