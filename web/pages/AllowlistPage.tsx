import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AllowAlert, AllowCompare, AllowInfo } from '../../shared/allowlist.ts';
import { api } from '../api.ts';
import { Badge, Button, CheckboxField, ErrorText, Notice, Table } from '../components/ui.tsx';
import { errorText } from '../errors.ts';

// How many addresses a prefix covers: 256, 65 536, or 2^64 when it gets silly
function sizeOf(info: AllowInfo, locale: string) {
  if (info.version === null || info.bits === null) return null;
  const free = (info.version === 4 ? 32 : 128) - info.bits;
  if (free === 0) return null;
  return free <= 32 ? (2 ** free).toLocaleString(locale) : `2^${free}`;
}

// What the entry is: kind, known operator, owner and country from the local GeoIP files
function Identity({ info }: Readonly<{ info: AllowInfo }>) {
  const { t, i18n } = useTranslation();
  const size = sizeOf(info, i18n.language);
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <Badge tone={info.kind === 'public' ? 'neutral' : 'ok'}>{t(`allowlist.kind.${info.kind}`)}</Badge>
      {info.provider && <Badge tone="warn">{info.provider}</Badge>}
      {info.wide && !info.provider && <Badge tone="warn">{t('allowlist.wideBadge')}</Badge>}
      {info.org && <span className="text-muted">{info.org}</span>}
      {info.asn && <span className="font-mono text-muted">AS{info.asn}</span>}
      {info.country && <span className="text-muted">{info.country}</span>}
      {size && <span className="text-muted">{t('allowlist.size', { size })}</span>}
    </div>
  );
}

// One alert: what, then where, in plain words
function AlertLine({ alert, nameOf }: Readonly<{ alert: AllowAlert; nameOf: (id: number) => string }>) {
  const { t } = useTranslation();
  const hosts = alert.hostIds.map(nameOf).join(', ');
  return (
    <Notice tone={alert.kind === 'localPartial' ? 'accent' : 'warn'}>
      <span className="font-mono font-medium">{alert.entry}</span>
      {t('library.sep')}
      {t(`allowlist.alert.${alert.kind}`, { hosts })}
    </Notice>
  );
}

export function AllowlistPage() {
  const { t } = useTranslation();
  const compare = useQuery({
    queryKey: ['all', 'ignoreip'],
    queryFn: () => api.get<{ compare: AllowCompare }>('/all/ignoreip'),
  });
  const [search, setSearch] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const data = compare.data?.compare;
  const readable = data?.hosts.filter((h) => !h.error) ?? [];
  const nameOf = (id: number) => data?.hosts.find((h) => h.hostId === id)?.name ?? `#${id}`;
  const needle = search.trim().toLowerCase();
  const shown = (data?.entries ?? []).filter(
    (e) =>
      (!onlyDiff || e.on.length < readable.length) &&
      (!needle ||
        e.entry.toLowerCase().includes(needle) ||
        [e.info.org, e.info.provider].some((v) => v?.toLowerCase().includes(needle))),
  );

  return (
    <div className="page space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">{t('allowlist.title')}</h1>
        <Button variant="secondary" size="sm" disabled={compare.isFetching} onClick={() => compare.refetch()}>
          {t('common.refresh')}
        </Button>
      </div>
      <p className="max-w-4xl text-sm text-muted">{t('allowlist.intro')}</p>
      <ErrorText>{compare.error && errorText(t, compare.error)}</ErrorText>
      {compare.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {data && (
        <>
          {data.you.coveredOn.length > 0 && data.you.notCoveredOn.length === 0 && (
            <Notice tone="ok">{t('allowlist.youEverywhere', { ip: data.you.ip })}</Notice>
          )}
          {data.alerts.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-sm font-semibold">{t('allowlist.alertsTitle', { count: data.alerts.length })}</h2>
              {data.alerts.map((a) => (
                <AlertLine key={`${a.kind}-${a.entry}`} alert={a} nameOf={nameOf} />
              ))}
            </div>
          )}
          {data.hosts
            .filter((h) => h.error)
            .map((h) => (
              <p key={h.hostId} className="text-xs">
                <span className="font-medium text-danger">{h.name}</span>
                {t('library.sep')}
                {t('allowlist.unread', { error: h.error })}
              </p>
            ))}
          <div className="flex flex-wrap items-center gap-4">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('allowlist.search')}
              aria-label={t('allowlist.search')}
              className="w-full max-w-sm rounded-md border border-border bg-bg0 px-2.5 py-1.5 text-sm outline-none focus:border-accent"
            />
            <CheckboxField
              label={t('allowlist.onlyDiff')}
              checked={onlyDiff}
              onChange={(e) => setOnlyDiff(e.target.checked)}
            />
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-muted">{t('allowlist.empty')}</p>
          ) : (
            <Table columns={[t('ignore.entry'), t('allowlist.identity'), ...readable.map((h) => h.name)]}>
              {shown.map((e) => (
                <tr key={e.entry}>
                  <td className="font-mono text-sm">{e.entry}</td>
                  <td>
                    <Identity info={e.info} />
                  </td>
                  {readable.map((h) => {
                    const on = e.on.find((o) => o.hostId === h.hostId);
                    if (!on) {
                      return (
                        <td key={h.hostId} className="text-muted" title={t('allowlist.absent')}>
                          -
                        </td>
                      );
                    }
                    return (
                      <td key={h.hostId} title={on.jails.join(', ')}>
                        {on.all ? (
                          <Badge tone="ok">{t('ignore.allJails', { count: on.jails.length })}</Badge>
                        ) : (
                          <Badge>{t('allowlist.someJails', { count: on.jails.length })}</Badge>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </div>
  );
}
