import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { JailRow, LocatedBan } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { IpIdentity } from '../components/IpIdentity.tsx';
import { Badge, Button, Card, ErrorText, Modal, Notice, Table } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { ALL_HOSTS, hostBase, hostsQuery, parseHostParam } from '../hosts.ts';
import { repeatOffence, stripPosition } from '../ipHistory.ts';
import { useJailColors } from '../jailColors.ts';
import { BanEverywhere } from './BanEverywhere.tsx';
import { BanForm, BanRowView, bansKey, formatDuration } from './JailsPage.tsx';
import { IpLog } from './LogPage.tsx';
import { IpBlocklistsCard } from './ManualBlocklist.tsx';

// The API maximum: past it the page says "at least"
const HISTORY_LIMIT = 1000;
const REFRESH_MS = 15_000;
const PAGE = 50;
const route = getRouteApi('/app/hosts/$hostId/ips/$ip');

// Every ban of the address on one line, from the first to the last, coloured by jail
function BanStrip({ bans, first, last }: Readonly<{ bans: LocatedBan[]; first: number; last: number }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const colorOf = useJailColors(bans.map((b) => b.jail));
  return (
    <Card title={t('ip.strip')}>
      <div className="relative h-6">
        <span aria-hidden="true" className="absolute top-1/2 right-0 left-0 h-0.5 -translate-y-1/2 bg-border" />
        {bans.map((b) => {
          const time = new Date(b.bannedAt).getTime();
          return (
            <span
              key={`${b.jail}-${b.bannedAt}`}
              title={`${formatDate(b.bannedAt)} · ${b.jail}`}
              className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-bg1"
              style={{ left: `${1 + stripPosition(time, first, last) * 98}%`, background: colorOf(b.jail) }}
            />
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{formatDate(new Date(first).toISOString())}</span>
        <span>{formatDate(new Date(last).toISOString())}</span>
      </div>
    </Card>
  );
}

// Under a day, in hours: "every 0.2 days" reads badly
const frequencyText = (t: TFunction, days: number) =>
  days >= 1 ? t('ip.everyDays', { count: days }) : t('ip.everyHours', { count: Math.max(1, Math.round(days * 24)) });

// Ban this address from its own page; recidive first when it runs: the usual answer to a returning one
function BanThisAddress({ hostId, ip }: Readonly<{ hostId: number; ip: string }>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const jails = useQuery({
    queryKey: ['hosts', hostId, 'jails'],
    queryFn: () => api.get<{ jails: JailRow[] }>(`${hostBase(hostId)}/jails`),
  });
  const running = jails.data?.jails.filter((j) => j.running) ?? [];
  if (running.length === 0) return null;
  const recidive = running.some((j) => j.name === 'recidive');
  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        {t('jails.banFromIp')}
      </Button>
      <Modal open={open} title={t('jails.banTitle')} onClose={() => setOpen(false)}>
        {recidive && <p className="mb-3 text-sm text-muted">{t('jails.recidiveHint')}</p>}
        <BanForm
          hostId={hostId}
          jails={running}
          initialTarget={ip}
          initialJail={recidive ? 'recidive' : ''}
          onDone={() => setOpen(false)}
        />
      </Modal>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <p className="text-lg font-semibold">{value}</p>
      <p className="text-sm text-muted">{label}</p>
    </Card>
  );
}

// One address on one instance: where it comes from, what is banned now, everything before
export function IpPage() {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const canWrite = useCanChangeFail2ban();
  const { hostId: hostParam, ip } = route.useParams();
  const hostId = parseHostParam(hostParam);
  const base = hostBase(hostId);
  const [shown, setShown] = useState(PAGE);
  const host = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId);

  const history = useQuery({
    queryKey: ['hosts', hostId, 'history', ip],
    queryFn: () =>
      api.get<{ bans: LocatedBan[] }>(`${base}/history?ip=${encodeURIComponent(ip)}&limit=${HISTORY_LIMIT}`),
    refetchInterval: REFRESH_MS,
  });
  // Same cache as the Jails page, filtered here
  const active = useQuery({
    queryKey: bansKey(hostId),
    queryFn: () => api.get<{ bans: LocatedBan[] }>(`${base}/bans`),
    refetchInterval: REFRESH_MS,
  });

  const past = history.data?.bans ?? [];
  // A column for the sites only when one of the bans names one (web jails)
  const targeted = past.some((b) => b.domain || b.path);
  const current = active.data?.bans.filter((b) => b.ip === ip) ?? [];
  const safe = past[0]?.safe ?? current[0]?.safe ?? null;
  const jails = [...new Set(past.map((b) => b.jail))];
  const total = past.length >= HISTORY_LIMIT ? `${HISTORY_LIMIT}+` : String(past.length);
  const offence = repeatOffence(past);

  return (
    <div className="page space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="flex flex-wrap items-center gap-2 break-all font-mono text-xl font-semibold">
            {ip}
            {offence.repeat && <Badge tone="danger">{t('ip.repeat')}</Badge>}
          </h1>
          {canWrite && hostId !== ALL_HOSTS && <BanThisAddress hostId={hostId} ip={ip} />}
          {canWrite && <BanEverywhere ip={ip} />}
        </div>
        {host && <p className="text-sm text-muted">{t('ip.onInstance', { name: host.name })}</p>}
        {hostId === ALL_HOSTS && <p className="text-sm text-muted">{t('ip.onAllInstances')}</p>}
      </div>
      {safe && (
        <Notice>
          <strong>{t(`safeRanges.names.${safe}`)}</strong> : {t(`safeRanges.why.${safe}`)}
        </Notice>
      )}
      <IpIdentity ip={ip} />

      {hostId !== ALL_HOSTS && <IpBlocklistsCard hostId={hostId} ip={ip} />}

      <ErrorText>{history.error && errorText(t, history.error)}</ErrorText>
      {history.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {history.data && past.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Fact label={t('ip.totalBans')} value={total} />
          <Fact label={t('ip.jails')} value={jails.join(', ')} />
          <Fact label={t('ip.firstBan')} value={formatDate(past.at(-1)?.bannedAt ?? null)} />
          <Fact label={t('ip.lastBan')} value={formatDate(past[0]?.bannedAt ?? null)} />
          {offence.everyDays !== null && <Fact label={t('ip.frequency')} value={frequencyText(t, offence.everyDays)} />}
        </div>
      )}
      {past.length > 1 && <BanStrip bans={past} first={offence.first} last={offence.last} />}

      <h2 className="pt-2 text-base font-semibold">{t('jails.bansTitle')}</h2>
      <ErrorText>{active.error && errorText(t, active.error)}</ErrorText>
      {active.data &&
        (current.length === 0 ? (
          <p className="text-sm text-muted">{t('ip.notBanned')}</p>
        ) : (
          <Table
            columns={[
              t('jails.ip'),
              t('geoip.origin'),
              t('jails.jail'),
              t('jails.bannedAt'),
              t('jails.expires'),
              t('jails.failures'),
              '',
            ]}
          >
            {current.map((ban) => (
              <BanRowView key={`${ban.hostId}-${ban.jail}`} hostId={hostId} ban={ban} canWrite={canWrite} />
            ))}
          </Table>
        ))}

      <h2 className="pt-2 text-base font-semibold">{t('ip.history')}</h2>
      {history.data &&
        (past.length === 0 ? (
          <p className="text-sm text-muted">{t('ip.noHistory')}</p>
        ) : (
          <Table
            columns={[
              t('jails.bannedAt'),
              t('jails.jail'),
              ...(targeted ? [t('domains.target')] : []),
              t('jails.bantime'),
              t('jails.failures'),
            ]}
          >
            {past.slice(0, shown).map((ban) => (
              <tr key={`${ban.jail}-${ban.bannedAt}`}>
                <td className="whitespace-nowrap text-muted">{formatDate(ban.bannedAt)}</td>
                <td>{ban.jail}</td>
                {targeted && (
                  <td className="max-w-96 truncate font-mono text-xs" title={`${ban.domain ?? ''}${ban.path ?? ''}`}>
                    {ban.domain || ban.path ? (
                      <>
                        {ban.domain}
                        <span className="text-muted">{ban.path}</span>
                      </>
                    ) : (
                      <span className="text-muted">-</span>
                    )}
                  </td>
                )}
                <td className="whitespace-nowrap text-muted">{formatDuration(t, ban.bantime)}</td>
                <td className="text-muted">{ban.failures}</td>
              </tr>
            ))}
          </Table>
        ))}
      {past.length > shown && (
        <Button variant="secondary" onClick={() => setShown(shown + PAGE)}>
          {t('audit.loadMore')}
        </Button>
      )}

      {hostId !== ALL_HOSTS && <IpLog hostId={hostId} ip={ip} />}
    </div>
  );
}
