import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LOGLEVELS, type Loglevel } from '../../shared/fail2ban.ts';
import { LOG_PAGE, type LogLine, type LogResult } from '../../shared/logs.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { HostSwitch } from '../components/HostSwitch.tsx';
import { Badge, Button, CheckboxField, ErrorText, Notice, Table } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { useHostWritable } from '../hosts.ts';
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
const inputClass =
  'rounded-md border border-border bg-bg0 px-3 py-1.5 text-sm text-text outline-none focus:border-accent';

export type LogFilters = { ip?: string; jail?: string; q?: string; level?: string; events?: boolean };

const queryOf = (filters: LogFilters, before?: number) => {
  const params = new URLSearchParams({ limit: String(LOG_PAGE) });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value));
  if (before) params.set('before', String(before));
  return params.toString();
};

// fail2ban's log lines, newest first, page by page: the reader of the Log page and of an address
export function useLogLines(hostId: number, filters: LogFilters, live = false) {
  return useInfiniteQuery({
    queryKey: ['hosts', hostId, 'logs', filters],
    queryFn: ({ pageParam }) => api.get<LogResult>(`/hosts/${hostId}/logs?${queryOf(filters, pageParam)}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.lines.at(-1)?.time : undefined),
    refetchInterval: live ? REFRESH_MS : false,
  });
}

export function LogTable({ hostId, lines }: Readonly<{ hostId: number; lines: LogLine[] }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  return (
    <Table columns={[t('logs.time'), t('logs.level'), t('logs.jail'), t('logs.message')]}>
      {lines.map((line, i) => (
        // Several lines can share a millisecond: the position tells them apart
        // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id, and pages only grow at the end
        <tr key={`${line.time}-${i}`}>
          <td className="whitespace-nowrap text-xs text-muted">{formatDate(new Date(line.time).toISOString())}</td>
          <td>
            <Badge tone={LEVEL_TONES[line.level] ?? 'neutral'}>{line.level}</Badge>
          </td>
          <td className="text-xs">{line.jail ?? ''}</td>
          <td className="font-mono text-xs break-all">
            {line.ip && line.event ? (
              <>
                {t(`logs.events.${line.event}`)} <IpLink hostId={hostId} ip={line.ip} />
              </>
            ) : (
              line.message
            )}
          </td>
        </tr>
      ))}
    </Table>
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
  return (
    <>
      <ErrorText>{log.error && errorText(t, log.error)}</ErrorText>
      {log.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {first && !first.readable && <LogUnreadable path={first.path} />}
      {first?.readable &&
        (lines.length === 0 ? (
          <p className="text-sm text-muted">{empty}</p>
        ) : (
          <>
            {source && <p className="text-xs text-muted">{t('logs.source', { path: first.path })}</p>}
            <LogTable hostId={hostId} lines={lines} />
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
  if (!level) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      {t('logs.loglevel')}
      <select
        className={inputClass}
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
      </select>
    </label>
  );
}

function HostLog({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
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
        <input className={inputClass} placeholder={t('logs.ip')} value={typed.ip} onChange={type('ip')} />
        <input className={inputClass} placeholder={t('logs.jail')} value={typed.jail} onChange={type('jail')} />
        <input className={inputClass} placeholder={t('logs.search')} value={typed.q} onChange={type('q')} />
        <select
          className={inputClass}
          value={level}
          onChange={(e) => setLevel(e.target.value)}
          aria-label={t('logs.level')}
        >
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {l || t('logs.allLevels')}
            </option>
          ))}
        </select>
        <CheckboxField label={t('logs.eventsOnly')} checked={events} onChange={(e) => setEvents(e.target.checked)} />
        <CheckboxField label={t('logs.live')} checked={live} onChange={(e) => setLive(e.target.checked)} />
        <div className="ml-auto">
          <LoglevelPicker hostId={hostId} />
        </div>
      </div>
      <LogResults hostId={hostId} log={log} empty={t('logs.empty')} source />
    </div>
  );
}

export function LogPage() {
  const { t } = useTranslation();
  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('logs.title')}</h1>
      <p className="text-sm text-muted">{t('logs.intro')}</p>
      <HostSwitch>{(hostId) => <HostLog key={hostId} hostId={hostId} />}</HostSwitch>
    </div>
  );
}
