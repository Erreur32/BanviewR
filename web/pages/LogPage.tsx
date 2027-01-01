import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LOGLEVELS, type Loglevel } from '../../shared/fail2ban.ts';
import type { IpGeo } from '../../shared/geoip.ts';
import { type AllLogResult, LOG_PAGE, type LogLine, type LogResult } from '../../shared/logs.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { BanTarget } from '../components/BanTarget.tsx';
import { inputClass, Picker } from '../components/fields.tsx';
import { HostPage, useHost } from '../components/HostSwitch.tsx';
import { HostTag } from '../components/HostTag.tsx';
import { Flag, useCountryName } from '../components/IpOrigin.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, CheckboxField, frameClass, Notice } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { ALL_HOSTS, useHostWritable } from '../hosts.ts';
import { useSettled } from '../settled.ts';
import { notify } from '../stores/notificationStore.ts';
import { IpLink } from './JailsPage.tsx';

const REFRESH_MS = 10_000;
const LEVELS = ['', 'ERROR', 'WARNING', 'NOTICE', 'INFO'] as const;
const LEVEL_TONES: Record<string, 'danger' | 'warn' | 'accent' | 'neutral'> = {
  ERROR: 'danger',
  CRITICAL: 'danger',
  WARNING: 'warn',
  NOTICE: 'accent',
};

export type LogFilters = { ip?: string; jail?: string; q?: string; level?: string; events?: boolean };

const queryOf = (filters: LogFilters, before?: number) => {
  const params = new URLSearchParams({ limit: String(LOG_PAGE) });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value));
  if (before) params.set('before', String(before));
  return params.toString();
};

// fail2ban's log lines, newest first, page by page: the reader of the Log page and of an address
// In the global view: every instance's lines merged by time, each with its instance
type LogPageResult = LogResult & Partial<Pick<AllLogResult, 'unreadable' | 'unreachable'>>;
const readAll = async (query: string): Promise<LogPageResult> => {
  const all = await api.get<AllLogResult>(`/all/logs?${query}`);
  return { ...all, path: null, readable: true };
};

export function useLogLines(hostId: number, filters: LogFilters, live = false) {
  return useInfiniteQuery({
    queryKey: ['hosts', hostId, 'logs', filters],
    queryFn: ({ pageParam }) =>
      hostId === ALL_HOSTS
        ? readAll(queryOf(filters, pageParam))
        : api.get<LogPageResult>(`/hosts/${hostId}/logs?${queryOf(filters, pageParam)}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.lines.at(-1)?.time : undefined),
    refetchInterval: live ? REFRESH_MS : false,
  });
}

// Each kind of line in its colour: a ban stands out, an unban reads as done
const EVENT_LOOK: Record<string, { badge: 'danger' | 'warn' | 'ok' | 'accent' | 'neutral'; row: string }> = {
  ban: { badge: 'danger', row: 'border-l-danger bg-danger/5' },
  restore: { badge: 'danger', row: 'border-l-danger/60' },
  found: { badge: 'warn', row: 'border-l-warn/70' },
  unban: { badge: 'ok', row: 'border-l-ok/70' },
  already: { badge: 'neutral', row: 'border-l-border' },
  ignore: { badge: 'accent', row: 'border-l-accent/50' },
};
// fail2ban says why it left an address alone: "Ignore 1.2.3.4 by ip" (ignoreip), "by ignoreself rule"...
const IGNORE_RULES = new Set(['ip', 'ignoreself rule', 'dns', 'command']);
const ignoreRule = (message: string) => / by (.+)$/.exec(message)?.[1] ?? null;
const LEVEL_ROW: Record<string, string> = {
  ERROR: 'border-l-danger',
  CRITICAL: 'border-l-danger',
  WARNING: 'border-l-warn',
};

// Why fail2ban left the address alone, in words; a rule it names otherwise is shown as it wrote it
function IgnoreRule({ message }: Readonly<{ message: string }>) {
  const { t } = useTranslation();
  const rule = ignoreRule(message);
  if (!rule) return null;
  return (
    <span className="text-xs text-muted" title={message}>
      {IGNORE_RULES.has(rule) ? t(`logs.ignoreRules.${rule}`) : rule}
    </span>
  );
}

// Its own table, not the shared one: the message takes the room left and wraps, the other columns
// stay narrow on one line
export function LogTable({
  hostId,
  lines,
  geo = {},
}: Readonly<{ hostId: number; lines: LogLine[]; geo?: Record<string, IpGeo> }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const countryName = useCountryName();
  const head = 'whitespace-nowrap px-3 py-2 font-medium';
  const merged = lines.some((l) => l.hostId !== undefined);
  return (
    <div className={`${frameClass} overflow-x-auto`}>
      <table className="w-full text-left text-sm">
        <thead className="border-border border-b bg-bg2/60 text-muted text-xs">
          <tr>
            <th className={head}>{t('logs.time')}</th>
            {merged && <th className={head}>{t('logs.instance')}</th>}
            <th className={head}>{t('logs.level')}</th>
            <th className={head}>{t('logs.jail')}</th>
            <th className={`${head} w-full`}>{t('logs.message')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {lines.map((line, i) => {
            const look = line.event ? EVENT_LOOK[line.event] : undefined;
            const where = line.ip ? geo[line.ip] : null;
            return (
              <tr
                // Several lines can share a millisecond: the position tells them apart
                // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id, and pages only grow at the end
                key={`${line.time}-${i}`}
                className={`border-l-2 ${look?.row ?? LEVEL_ROW[line.level] ?? 'border-l-transparent'}`}
              >
                <td className="whitespace-nowrap px-3 py-1.5 align-top font-mono text-xs text-muted">
                  {formatDate(new Date(line.time).toISOString())}
                </td>
                {merged && (
                  <td className="px-3 py-1.5 align-top">
                    {line.hostId !== undefined && <HostTag hostId={line.hostId} />}
                  </td>
                )}
                <td className="px-3 py-1.5 align-top">
                  <Badge tone={LEVEL_TONES[line.level] ?? 'neutral'}>{line.level}</Badge>
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 align-top text-xs font-medium text-accent">
                  {line.jail ?? ''}
                </td>
                <td className="px-3 py-1.5 align-top">
                  {line.ip && line.event ? (
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Badge tone={look?.badge ?? 'neutral'}>{t(`logs.eventNames.${line.event}`)}</Badge>
                      {where?.country && (
                        <span title={countryName(where.country)}>
                          <Flag code={where.country} />
                        </span>
                      )}
                      <span className="font-mono text-xs">
                        <IpLink hostId={line.hostId ?? hostId} ip={line.ip} />
                      </span>
                      {where?.org && (
                        <span
                          className="truncate text-xs text-muted"
                          title={where.asn ? `AS${where.asn} ${where.org}` : where.org}
                        >
                          {where.org}
                        </span>
                      )}
                      {line.event === 'ignore' && <IgnoreRule message={line.message} />}
                      <BanTarget domain={line.domain} path={line.path} className="max-w-96" />
                    </span>
                  ) : (
                    <span className="font-mono text-xs break-words text-text/90">{line.message}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Why there is nothing to show: the log is not a file, or not reachable from here
export function LogUnreadable({ path }: Readonly<{ path: string | null }>) {
  const { t } = useTranslation();
  return <Notice>{path ? t('logs.unreadable', { path }) : t('logs.notFile')}</Notice>;
}

// Lines, or why there are none, then the next page on demand
function LogResults({
  hostId,
  log,
  empty,
  source = false,
}: Readonly<{ hostId: number; log: ReturnType<typeof useLogLines>; empty: string; source?: boolean }>) {
  const { t } = useTranslation();
  const first = log.data?.pages[0];
  const lines = log.data?.pages.flatMap((p) => p.lines) ?? [];
  const geo = Object.assign({}, ...(log.data?.pages.map((p) => p.geo ?? {}) ?? []));
  return (
    <>
      <QueryStatus query={log} />
      {first && !first.readable && <LogUnreadable path={first.path} />}
      {(first?.unreadable?.length ?? 0) + (first?.unreachable?.length ?? 0) > 0 && (
        <Notice>
          {t('logs.leftOut', {
            names: [...(first?.unreadable ?? []), ...(first?.unreachable ?? [])].map((h) => h.name).join(', '),
          })}
        </Notice>
      )}
      {first?.readable &&
        (lines.length === 0 ? (
          <p className="text-sm text-muted">{empty}</p>
        ) : (
          <>
            {source && first.path && <p className="text-xs text-muted">{t('logs.source', { path: first.path })}</p>}
            <LogTable hostId={hostId} lines={lines} geo={geo} />
          </>
        ))}
      {log.hasNextPage && (
        <Button variant="secondary" size="sm" onClick={() => log.fetchNextPage()} disabled={log.isFetchingNextPage}>
          {t('logs.older')}
        </Button>
      )}
    </>
  );
}

// The address page's part: what fail2ban wrote about this address (failures, bans, unbans)
export function IpLog({ hostId, ip }: Readonly<{ hostId: number; ip: string }>) {
  const { t } = useTranslation();
  const log = useLogLines(hostId, { ip });
  return (
    <>
      <h2 className="pt-2 text-base font-semibold">{t('logs.ipTitle')}</h2>
      <LogResults hostId={hostId} log={log} empty={t('logs.ipEmpty')} />
    </>
  );
}

// What fail2ban writes to its log: shown to all, changed by an admin (agent: AGENT_CONFIG=true there)
function LoglevelPicker({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isAdmin = useCanChangeFail2ban('admin');
  const configWritable = useHostWritable(hostId, 'config');
  const key = ['hosts', hostId, 'loglevel'];
  const current = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ level: Loglevel | null; persistable: boolean }>(`/hosts/${hostId}/loglevel`),
  });
  const change = useMutation({
    mutationFn: (level: Loglevel) =>
      api.put<{ level: Loglevel | null; persisted: boolean }>(`/hosts/${hostId}/loglevel`, { level }),
    onSuccess: ({ level, persisted }) => {
      queryClient.setQueryData(key, { level, persistable: persisted });
      notify(persisted ? 'success' : 'warning', t(persisted ? 'logs.loglevelSaved' : 'logs.loglevelApplied'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const level = current.data?.level;
  const id = useId();
  if (!level) return null;
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm text-muted">
      {t('logs.loglevel')}
      <Picker
        id={id}
        className="w-40"
        value={level}
        disabled={!isAdmin || !configWritable || change.isPending}
        title={t('logs.loglevelHint')}
        onChange={(e) => change.mutate(e.target.value as Loglevel)}
      >
        {LOGLEVELS.map((l) => (
          <option key={l} value={l}>
            {l}
          </option>
        ))}
      </Picker>
    </label>
  );
}

function HostLog({ hostId: chosen }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const { list } = useHost();
  // In the global view: one machine's log, the other filters kept. One removed since reads as all
  const [machine, setMachine] = useState(ALL_HOSTS);
  const hostId = chosen === ALL_HOSTS && list.some((h) => h.id === machine) ? machine : chosen;
  const [typed, setTyped] = useState({ ip: '', jail: '', q: '' });
  const [level, setLevel] = useState('');
  const [events, setEvents] = useState(false);
  const [live, setLive] = useState(true);
  const settled = useSettled(typed);
  const log = useLogLines(hostId, { ...settled, level, events }, live);
  const type = (key: keyof typeof typed) => (e: { target: { value: string } }) =>
    setTyped((v) => ({ ...v, [key]: e.target.value }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {chosen === ALL_HOSTS && (
          <Picker
            className="w-52"
            value={hostId}
            onChange={(e) => setMachine(Number(e.target.value))}
            aria-label={t('logs.instance')}
          >
            <option value={ALL_HOSTS}>{t('nav.allInstances', { n: list.length })}</option>
            {list.map((host) => (
              <option key={host.id} value={host.id}>
                {host.name}
              </option>
            ))}
          </Picker>
        )}
        <input className={inputClass} placeholder={t('logs.ip')} value={typed.ip} onChange={type('ip')} />
        <input className={inputClass} placeholder={t('logs.jail')} value={typed.jail} onChange={type('jail')} />
        <input className={inputClass} placeholder={t('logs.search')} value={typed.q} onChange={type('q')} />
        <Picker className="w-48" value={level} onChange={(e) => setLevel(e.target.value)} aria-label={t('logs.level')}>
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {l || t('logs.allLevels')}
            </option>
          ))}
        </Picker>
        <CheckboxField label={t('logs.eventsOnly')} checked={events} onChange={(e) => setEvents(e.target.checked)} />
        <CheckboxField label={t('logs.live')} checked={live} onChange={(e) => setLive(e.target.checked)} />
        {hostId !== ALL_HOSTS && (
          <div className="ml-auto">
            <LoglevelPicker key={hostId} hostId={hostId} />
          </div>
        )}
      </div>
      <LogResults hostId={hostId} log={log} empty={t('logs.empty')} source />
    </div>
  );
}

export function LogPage() {
  const { t } = useTranslation();
  return (
    <HostPage icon="log" title={t('logs.title')} intro={t('logs.intro')} global>
      {(hostId) => <HostLog key={hostId} hostId={hostId} />}
    </HostPage>
  );
}
