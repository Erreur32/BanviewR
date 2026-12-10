import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AllowAlert, AllowCompare, AllowInfo } from '../../shared/allowlist.ts';

type AlertKind = AllowAlert['kind'];
// Alerts about one entry of the table, shown on its row; the reader's own address stays on top
const ROW_KINDS: AlertKind[] = ['localPartial', 'provider', 'wide'];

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

// The reader's own address: the one alert worth a full line
function YouAlert({ alert, nameOf }: Readonly<{ alert: AllowAlert; nameOf: (id: number) => string }>) {
  const { t } = useTranslation();
  return (
    <Notice tone="warn">
      <span className="font-mono font-medium">{alert.entry}</span>
      {t('library.sep')}
      {t(`allowlist.alert.${alert.kind}`, { hosts: alert.hostIds.map(nameOf).join(', ') })}
    </Notice>
  );
}

// An entry's alerts, short on its row, the whole sentence in the tooltip
function RowAlerts({ alerts, nameOf }: Readonly<{ alerts: AllowAlert[]; nameOf: (id: number) => string }>) {
  const { t } = useTranslation();
  return alerts.map((a) => (
    <span key={a.kind} title={t(`allowlist.alert.${a.kind}`, { hosts: a.hostIds.map(nameOf).join(', ') })}>
      <Badge tone={a.kind === 'localPartial' ? 'neutral' : 'warn'}>
        {t(`allowlist.alertShort.${a.kind}`, { hosts: a.hostIds.map(nameOf).join(', ') })}
      </Badge>
    </span>
  ));
}

// One line of counters, one per kind of alert: a click shows only those entries
function AlertFilter({
  counts,
  value,
  onChange,
}: Readonly<{ counts: Map<AlertKind, number>; value: AlertKind | null; onChange: (kind: AlertKind | null) => void }>) {
  const { t } = useTranslation();
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-semibold">{t('allowlist.alertsTitle', { count: total })}</span>
      {ROW_KINDS.filter((k) => counts.get(k)).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => onChange(value === k ? null : k)}
          className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-xs ${value === k ? 'border-accent bg-accent/15' : 'border-border hover:bg-bg2'}`}
        >
          {t(`allowlist.alertFilter.${k}`)} ({counts.get(k)})
        </button>
      ))}
      {value && (
        <button type="button" className="cursor-pointer text-xs text-muted underline" onClick={() => onChange(null)}>
          {t('allowlist.alertFilter.all')}
        </button>
      )}
    </div>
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
  const [alertKind, setAlertKind] = useState<AlertKind | null>(null);
  const data = compare.data?.compare;
  const rowAlerts = (data?.alerts ?? []).filter((a) => ROW_KINDS.includes(a.kind));
  const alertsOf = (entry: string) => rowAlerts.filter((a) => a.entry === entry);
  const counts = new Map<AlertKind, number>();
  for (const a of rowAlerts) counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1);
  const readable = data?.hosts.filter((h) => !h.error) ?? [];
  const nameOf = (id: number) => data?.hosts.find((h) => h.hostId === id)?.name ?? `#${id}`;
  const needle = search.trim().toLowerCase();
  const shown = (data?.entries ?? []).filter(
    (e) =>
      (!onlyDiff || e.on.length < readable.length) &&
      (!alertKind || rowAlerts.some((a) => a.entry === e.entry && a.kind === alertKind)) &&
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
          {data.alerts
            .filter((a) => !ROW_KINDS.includes(a.kind))
            .map((a) => (
              <YouAlert key={a.kind} alert={a} nameOf={nameOf} />
            ))}
          {data.hosts
            .filter((h) => h.error)
            .map((h) => (
              <p key={h.hostId} className="text-xs">
                <span className="font-medium text-danger">{h.name}</span>
                {t('library.sep')}
                {t('allowlist.unread', { error: h.error })}
              </p>
            ))}
          <AlertFilter counts={counts} value={alertKind} onChange={setAlertKind} />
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
                    {alertsOf(e.entry).length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1 text-xs">
                        <RowAlerts alerts={alertsOf(e.entry)} nameOf={nameOf} />
                      </div>
                    )}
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
