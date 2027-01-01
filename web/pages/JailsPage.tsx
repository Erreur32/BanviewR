import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BAN_MANY_MAX,
  type BanManyResult,
  type BanStats,
  type JailAction,
  type JailRow,
  type LocatedBan,
  type UnreachableHost,
} from '../../shared/fail2ban.ts';
import type { HostRow } from '../../shared/hosts.ts';
import type { IpNote } from '../../shared/ipNotes.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useCurrentUser, useFormatDateTime } from '../auth.ts';
import { HostPage } from '../components/HostSwitch.tsx';
import { HostTag, JailWithHost } from '../components/HostTag.tsx';
import { NoteCells, NoteModal, useCanWriteNotes, useNoteOf } from '../components/IpNote.tsx';
import { IpOrigin, PlaceCell } from '../components/IpOrigin.tsx';
import { PickMachine } from '../components/Machines.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  ConfirmButton,
  ErrorText,
  Modal,
  Notice,
  PanelEmpty,
  Segmented,
  SelectField,
  Table,
  TabPanel,
  TextAreaField,
  TextField,
} from '../components/ui.tsx';
import { hourColumns } from '../dashboard.ts';
import { conflictText, errorText } from '../errors.ts';
import {
  ALL_HOSTS,
  hostBase,
  hostParam,
  hostsQuery,
  hostWritable,
  jailTarget,
  plainJail,
  useHostWritable,
} from '../hosts.ts';
import { useJailColors } from '../jailColors.ts';
import { JAIL_TABS, pagePath } from '../linkSearch.ts';
import { usePersisted } from '../persisted.ts';
import { notify } from '../stores/notificationStore.ts';
import { useTab } from '../tabs.ts';
import { Attempts } from './Attempts.tsx';
import { NewJailButton } from './NewJail.tsx';
import { SafeBans } from './SafeBans.tsx';

const REFRESH_MS = 15_000;
// fail2ban applies a ban at once but writes its database shortly after
const DB_WRITE_DELAY_MS = 1500;

const jailsKey = (hostId: number) => ['hosts', hostId, 'jails'];
// Shorter bans than the jail's bantime: 10 min to 7 days
const BAN_DURATIONS = [600, 3600, 6 * 3600, 86400, 7 * 86400];
const VIEWS = ['cards', 'table'] as const;
export const bansKey = (hostId: number) => ['hosts', hostId, 'bans'];

// The global view shows the same jails and bans: refreshed along with the instance
function useRefreshHost(hostId: number) {
  const queryClient = useQueryClient();
  return () => {
    for (const id of [hostId, ALL_HOSTS]) {
      queryClient.invalidateQueries({ queryKey: jailsKey(id) });
      setTimeout(() => queryClient.invalidateQueries({ queryKey: bansKey(id) }), DB_WRITE_DELAY_MS);
    }
  };
}

// One address, or a list pasted in; target and jail filled in when opened from an address
export function BanForm({
  hostId,
  jails,
  onDone,
  initialTarget = '',
  initialJail = '',
}: Readonly<{ hostId: number; jails: JailRow[]; onDone: () => void; initialTarget?: string; initialJail?: string }>) {
  const { t } = useTranslation();
  const refresh = useRefreshHost(hostId);
  const [jail, setJail] = useState(jails.some((j) => j.name === initialJail) ? initialJail : '');
  const [target, setTarget] = useState(initialTarget);
  const [many, setMany] = useState<'one' | 'many'>('one');
  const [list, setList] = useState('');
  const [failed, setFailed] = useState<BanManyResult['failed']>([]);
  const [duration, setDuration] = useState('');
  const selected = jail || jails[0]?.name || '';
  const targets = [...new Set(list.split(/[\s,;]+/).filter(Boolean))];
  // fail2ban bans for the jail's bantime: a shorter one is ended by BanviewR, a longer one cannot be
  const bantime = jails.find((j) => j.name === selected)?.config?.bantime ?? null;
  const fits = (seconds: number) => bantime === -1 || (bantime !== null && seconds < bantime);

  const ban = useMutation({
    mutationFn: () =>
      api.post(`/hosts/${hostId}/jails/${selected}/ban`, { target, ...(duration && { duration: Number(duration) }) }),
    onSuccess: () => {
      notify('success', t('jails.banned_ok', { target, jail: selected }));
      refresh();
      onDone();
    },
  });

  const banList = useMutation({
    mutationFn: () =>
      api.post<BanManyResult>(`/hosts/${hostId}/jails/${selected}/ban-many`, {
        targets,
        ...(duration && { duration: Number(duration) }),
      }),
    onSuccess: (result) => {
      refresh();
      setFailed(result.failed);
      if (result.banned) notify('success', t('jails.bannedMany', { count: result.banned, jail: selected }));
      // The refused ones stay on screen to fix
      if (result.failed.length === 0) onDone();
      else setList(result.failed.map((f) => f.target).join('\n'));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (many === 'many') banList.mutate();
    else ban.mutate();
  }
  const pending = ban.isPending || banList.isPending;
  const error = ban.error ?? banList.error;

  return (
    <form onSubmit={submit}>
      <ErrorText>{error && conflictText(t, error, 'jails.ownAddress')}</ErrorText>
      <div className="mb-4">
        <Segmented
          label={t('jails.banMode')}
          options={[
            { value: 'one', label: t('jails.banOne') },
            { value: 'many', label: t('jails.banMany') },
          ]}
          value={many}
          onChange={setMany}
        />
      </div>
      {many === 'one' ? (
        <TextField
          label={t('jails.target')}
          hint={t('jails.targetHint')}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          maxLength={64}
          required
          autoFocus
        />
      ) : (
        <TextAreaField
          label={t('jails.targets', { count: targets.length })}
          hint={t('jails.targetsHint', { max: BAN_MANY_MAX })}
          value={list}
          onChange={(e) => setList(e.target.value)}
          rows={8}
          required
          autoFocus
        />
      )}
      {failed.length > 0 && (
        <div className="mb-4">
          <Notice>
            <p>{t('jails.banFailed', { count: failed.length })}</p>
            <ul className="mt-1 font-mono text-xs">
              {failed.map((f) => (
                <li key={f.target}>
                  {f.target} : {f.error}
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      )}
      <div className="grid gap-x-4 sm:grid-cols-2">
        <SelectField
          label={t('jails.jail')}
          value={selected}
          onChange={(e) => {
            setJail(e.target.value);
            setDuration('');
          }}
        >
          {jails.map((j) => (
            <option key={j.name} value={j.name}>
              {j.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('jails.duration')}
          hint={t('jails.durationHint')}
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
        >
          <option value="">{t('jails.jailBantime', { bantime: formatDuration(t, bantime) || '?' })}</option>
          {BAN_DURATIONS.filter(fits).map((s) => (
            <option key={s} value={s}>
              {formatDuration(t, s)}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="flex gap-2">
        <Button
          type="submit"
          variant="dangerStrong"
          disabled={
            pending || !selected || (many === 'many' && (targets.length === 0 || targets.length > BAN_MANY_MAX))
          }
        >
          {t('jails.banSubmit')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

// 600 -> 10 min, 3600 -> 1 h, 86400 -> 1 d
// Opens the address page: geo, current bans and full history
export function IpLink({ hostId, ip }: { hostId: number; ip: string }) {
  return (
    <Link
      to="/hosts/$hostId/ips/$ip"
      params={{ hostId: hostParam(hostId), ip }}
      className="text-accent hover:underline"
    >
      {ip}
    </Link>
  );
}

export function formatDuration(t: TFunction, seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return '';
  if (seconds < 0) return t('jails.permanent');
  if (seconds % 86400 === 0) return t('jails.days', { count: seconds / 86400 });
  if (seconds % 3600 === 0) return t('jails.hours', { count: seconds / 3600 });
  if (seconds % 60 === 0) return t('jails.minutes', { count: seconds / 60 });
  return t('jails.seconds', { count: seconds });
}

// Opens the jail's page: its settings, ignore list, unban all and filter test
// (in the global view, on the instance its name starts with)
export function JailLink({
  hostId,
  name,
  className = 'hover:text-accent hover:underline',
  children = name,
}: Readonly<{ hostId: number; name: string; className?: string; children?: ReactNode }>) {
  const target = jailTarget(name, hostId, useQuery(hostsQuery).data?.hosts ?? []);
  if (!target) return <span className={className}>{children}</span>;
  return (
    <Link
      to="/hosts/$hostId/jails/$jail"
      params={{ hostId: String(target.hostId), jail: target.jail }}
      className={className}
    >
      {children}
    </Link>
  );
}

// Reload, stop or start a jail: the same buttons on the card and in the table
// In the global view the jail says its machine: the action goes there, with fail2ban's jail name
function JailActions({ hostId, jail }: Readonly<{ hostId: number; jail: JailRow }>) {
  const { t } = useTranslation();
  const owner = jail.hostId ?? hostId;
  const refresh = useRefreshHost(owner);
  const writable = useHostWritable(owner);
  const act = useMutation({
    mutationFn: (action: JailAction) => api.post(`/hosts/${owner}/jails/${plainJail(jail.name)}/${action}`),
    onSuccess: (_, action) => {
      notify('success', t(`jails.done.${action}`, { name: jail.name }));
      refresh();
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });

  if (!writable) return null;
  if (!jail.running) {
    return (
      <Button size="sm" onClick={() => act.mutate('start')} disabled={act.isPending}>
        {t('jails.start')}
      </Button>
    );
  }
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => act.mutate('reload')} disabled={act.isPending}>
        {t('jails.reload')}
      </Button>
      {/* Only with a config: without one, a stopped jail could not come back */}
      {jail.config && (
        <ConfirmButton
          size="sm"
          confirmLabel={t('common.confirm')}
          onConfirm={() => act.mutate('stop')}
          disabled={act.isPending}
        >
          {t('jails.stop')}
        </ConfirmButton>
      )}
    </>
  );
}

function JailRowView({ hostId, jail, canWrite }: { hostId: number; jail: JailRow; canWrite: boolean }) {
  const { t } = useTranslation();
  return (
    <tr>
      <td className="font-medium">
        <JailLink hostId={hostId} name={jail.name}>
          <JailWithHost name={jail.name} />
        </JailLink>{' '}
        {!jail.running && <Badge>{t('jails.stopped')}</Badge>}
      </td>
      <td>
        <Badge tone={jail.currentlyBanned > 0 ? 'danger' : 'neutral'}>{jail.currentlyBanned}</Badge>
      </td>
      <td className="text-muted">{jail.totalBanned}</td>
      <td className="text-muted">{jail.currentlyFailed}</td>
      <td className="whitespace-nowrap text-muted">{formatDuration(t, jail.config?.bantime)}</td>
      <td className="text-muted">{jail.config?.maxretry}</td>
      <td>
        {canWrite && (
          <div className="flex justify-end gap-2">
            <JailActions hostId={hostId} jail={jail} />
          </div>
        )}
      </td>
    </tr>
  );
}

// One hour of a card's sparkline: bans of this jail only
type SparkHour = { key: string; label: string; bans: number };

// Card of the mockup: colour of the jail, bans now and over 24 h, hourly sparkline, settings, actions
// fail2ban's own counters since it started, and the files the jail watches
function JailPills({ jail }: Readonly<{ jail: JailRow }>) {
  const { t } = useTranslation();
  const files = jail.fileList.split(/\s+/).filter(Boolean);
  const pill = (label: string, value: number, tone = 'border-border text-muted') => (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] ${tone}`}>
      {label} <strong className="tabular-nums text-text">{value}</strong>
    </span>
  );
  return (
    <div className="flex flex-wrap gap-1.5">
      {pill(
        t('jails.pills.failing'),
        jail.currentlyFailed,
        jail.currentlyFailed ? 'border-warn/50 text-warn' : undefined,
      )}
      {pill(t('jails.pills.totalFailed'), jail.totalFailed)}
      {pill(t('jails.pills.totalBanned'), jail.totalBanned)}
      {files.length > 0 && (
        <span
          title={files.join('\n')}
          className="inline-flex items-center rounded border border-border px-1.5 py-0.5 text-[11px] text-muted"
        >
          {t('jails.pills.files', { count: files.length })}
        </span>
      )}
    </div>
  );
}

function JailCard({
  hostId,
  jail,
  color,
  hours,
  canWrite,
}: {
  hostId: number;
  jail: JailRow;
  color: string;
  hours: SparkHour[];
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const day = hours.reduce((sum, h) => sum + h.bans, 0);
  // Each card on its own scale: the 24 h total says how big it is
  const peak = Math.max(1, ...hours.map((h) => h.bans));
  const setting = (label: string, value: string | number | null | undefined) => (
    <span className="flex flex-col">
      <span className="text-[11px] text-muted">{label}</span>
      <span className="whitespace-nowrap font-mono text-xs">
        {value === null || value === undefined || value === '' ? '?' : value}
      </span>
    </span>
  );

  return (
    <article
      style={{
        borderTopColor: color,
        borderColor: jail.running ? `color-mix(in srgb, ${color} 33%, transparent)` : undefined,
      }}
      className={`flex flex-col gap-3.5 rounded-lg border border-border border-t-[3px] bg-bg1 p-4 ${jail.running ? '' : 'opacity-75'}`}
    >
      <header className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 font-mono text-sm font-semibold">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
          <span className="truncate">
            <JailLink hostId={hostId} name={jail.name}>
              {plainJail(jail.name)}
            </JailLink>
          </span>
        </h3>
        {jail.hostId !== undefined && <HostTag hostId={jail.hostId} />}
        <Badge tone={jail.running ? 'ok' : 'neutral'}>{t(jail.running ? 'jails.running' : 'jails.stopped')}</Badge>
      </header>
      <div className="flex gap-6">
        <span className="flex flex-col">
          <span className="text-xs text-muted">{t('jails.bannedNow')}</span>
          <span className="text-2xl font-semibold tabular-nums">{jail.currentlyBanned}</span>
        </span>
        <span className="flex flex-col">
          <span className="text-xs text-muted">{t('jails.bans24h')}</span>
          <span className="text-2xl font-semibold tabular-nums">{day}</span>
        </span>
      </div>
      <figure className="m-0">
        <figcaption className="sr-only">{t('jails.sparkCaption', { name: jail.name, count: day })}</figcaption>
        <div aria-hidden="true" className="flex h-9 items-end gap-[2px]">
          {hours.map((h) => (
            <span
              key={h.key}
              title={`${h.label} · ${h.bans}`}
              className="flex-1 rounded-t-[1px]"
              style={{
                height: `${Math.max(6, Math.round((h.bans / peak) * 100))}%`,
                background: h.bans ? color : `color-mix(in srgb, ${color} 20%, transparent)`,
              }}
            />
          ))}
        </div>
        <span className="mt-1 block text-[11px] text-muted">{t('jails.last24h')}</span>
      </figure>
      {jail.running && <JailPills jail={jail} />}
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {setting('maxretry', jail.config?.maxretry)}
        {setting('findtime', formatDuration(t, jail.config?.findtime))}
        {setting('bantime', formatDuration(t, jail.config?.bantime))}
        {setting(t('jails.filter'), jail.config?.filter)}
      </div>
      {canWrite && (
        <div className="mt-auto flex flex-wrap gap-2">
          <JailActions hostId={hostId} jail={jail} />
        </div>
      )}
    </article>
  );
}

// In the global view the row says its instance: the unban goes there, with fail2ban's jail name
function BanRowView({
  hostId,
  ban,
  canWrite,
  note,
}: Readonly<{ hostId: number; ban: LocatedBan; canWrite: boolean; note: ReactNode }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const owner = ban.hostId ?? hostId;
  const refresh = useRefreshHost(owner);
  const writable = useHostWritable(owner);
  const unban = useMutation({
    mutationFn: () => api.post(`/hosts/${owner}/jails/${plainJail(ban.jail)}/unban`, { target: ban.ip }),
    onSuccess: () => {
      notify('success', t('jails.unbanned', { target: ban.ip }));
      refresh();
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const expiresAt = new Date(new Date(ban.bannedAt).getTime() + ban.bantime * 1000).toISOString();

  return (
    <tr>
      <td className="font-mono text-xs">
        <IpLink hostId={hostId} ip={ban.ip} />
      </td>
      <PlaceCell ip={ban.ip} code={ban.geo?.country} />
      <td>
        <IpOrigin geo={ban.geo} safe={ban.safe} />
      </td>
      {note}
      <td>
        <JailWithHost name={ban.jail} />
      </td>
      <td className="whitespace-nowrap text-muted">{formatDate(ban.bannedAt)}</td>
      <td className="whitespace-nowrap text-muted">
        {ban.bantime === -1 ? t('jails.permanent') : formatDate(expiresAt)}
      </td>
      <td className="text-muted">{ban.failures}</td>
      <td>
        {canWrite && writable && (
          <div className="flex justify-end">
            <ConfirmButton
              size="sm"
              confirmLabel={t('common.confirm')}
              onConfirm={() => unban.mutate()}
              disabled={unban.isPending}
            >
              {t('jails.unban')}
            </ConfirmButton>
          </div>
        )}
      </td>
    </tr>
  );
}

// Bans running now. notes: a comment and tags per address, left out on the address's own page
export function BansTable({
  hostId,
  bans,
  canUnban,
  notes = true,
  flush,
}: Readonly<{
  hostId: number;
  bans: LocatedBan[];
  canUnban: (ban: LocatedBan) => boolean;
  notes?: boolean;
  flush?: boolean;
}>) {
  const { t } = useTranslation();
  const noteOf = useNoteOf();
  const canNote = useCanWriteNotes();
  const [note, setNote] = useState<IpNote | null>(null);
  return (
    <>
      <Table
        flush={flush}
        columns={[
          t('jails.ip'),
          t('geoip.place'),
          t('geoip.origin'),
          ...(notes ? [t('ipNote.comment'), t('ipNote.tags')] : []),
          t('jails.jail'),
          t('jails.bannedAt'),
          t('jails.expires'),
          t('jails.failures'),
          '',
        ]}
      >
        {bans.map((ban) => (
          <BanRowView
            key={`${ban.hostId}-${ban.jail}-${ban.ip}`}
            hostId={hostId}
            ban={ban}
            canWrite={canUnban(ban)}
            note={notes && <NoteCells note={noteOf(ban.ip)} onEdit={canNote ? setNote : null} />}
          />
        ))}
      </Table>
      <NoteModal note={note} onClose={() => setNote(null)} />
    </>
  );
}

// The jails and bans of one machine (hosts holds it alone), or of every one: hostId is then ALL_HOSTS,
// the names read "machine/jail", and each row acts on its own machine
function Jails({ hostId, hosts, canWrite }: Readonly<{ hostId: number; hosts: HostRow[]; canWrite: boolean }>) {
  const { t, i18n } = useTranslation();
  const { timezone } = useCurrentUser();
  const [view, setView] = usePersisted('bvr.jails.view', VIEWS, 'cards');
  // Jails or current bans, one at a time
  const [remembered, remember] = usePersisted('bvr.jails.tab', JAIL_TABS, 'jails');
  const [tab, open] = useTab('/jails', JAIL_TABS, remembered);
  const setTab = (next: typeof tab) => {
    remember(next);
    open(next);
  };
  const [banning, setBanning] = useState(false);
  // Same query as the dashboard: hourly bans per jail over the last 24 hours, from the local history
  const day = useQuery({
    queryKey: ['hosts', hostId, 'stats', 1],
    queryFn: () => api.get<{ stats: BanStats }>(`${hostBase(hostId)}/stats?days=1`),
    refetchInterval: 60_000,
    enabled: tab === 'jails' && view === 'cards',
  });
  const jails = useQuery({
    queryKey: jailsKey(hostId),
    queryFn: () => api.get<{ jails: JailRow[]; unreachable?: UnreachableHost[] }>(`${hostBase(hostId)}/jails`),
    refetchInterval: REFRESH_MS,
  });
  const bans = useQuery({
    queryKey: bansKey(hostId),
    queryFn: () => api.get<{ bans: LocatedBan[] }>(`${hostBase(hostId)}/bans`),
    refetchInterval: REFRESH_MS,
  });
  const running = jails.data?.jails.filter((j) => j.running) ?? [];
  const list = jails.data?.jails ?? [];
  const silent = jails.data?.unreachable ?? [];
  const runningOn = (id: number) =>
    running.filter((j) => (j.hostId ?? hostId) === id).map((j) => ({ ...j, name: plainJail(j.name) }));
  // Where an address can be banned from here
  const bannable = canWrite ? hosts.filter((h) => hostWritable(h) && runningOn(h.id).length > 0) : [];
  const colors = useJailColors(
    list.map((j) => j.name),
    hostId,
  );
  const columns = hourColumns(day.data?.stats.slots ?? [], {
    now: Math.floor(Date.now() / 1000),
    hours: 24,
    timezone,
    lang: i18n.language,
    colorOf: () => '',
  });
  // The jails and bans tabs show how many they hold
  const counts = { jails: jails.data && list.length, bans: bans.data?.bans.length, attempts: undefined };
  const cards = tab === 'jails' && list.length > 0 && view === 'cards';
  const hoursOf = (jail: string) =>
    columns.map((c) => ({ key: c.key, label: c.label, bans: c.parts.find((p) => p.name === jail)?.value ?? 0 }));

  return (
    <>
      <QueryStatus query={jails} />
      {silent.length > 0 && (
        <Notice tone="danger">{t('dashboard.partial', { names: silent.map((h) => h.name).join(', ') })}</Notice>
      )}
      <SafeBans hostId={hostId} bans={bans.data?.bans ?? []} />
      <Modal open={banning} title={t('jails.banTitle')} onClose={() => setBanning(false)}>
        <PickMachine hosts={bannable}>
          {(id) => <BanForm key={id} hostId={id} jails={runningOn(id)} onDone={() => setBanning(false)} />}
        </PickMachine>
      </Modal>
      <TabPanel
        label={t('jails.show')}
        tabs={JAIL_TABS.map((id) => ({
          id,
          label: t(`jails.tabs.${id}`),
          badge: counts[id],
          help: id === 'attempts' ? t('attempts.intro') : undefined,
        }))}
        value={tab}
        onChange={setTab}
        split={cards}
        tools={
          <>
            {tab === 'jails' && list.length > 0 && (
              <Segmented
                label={t('jails.view')}
                options={VIEWS.map((v) => ({ value: v, label: t(`jails.views.${v}`) }))}
                value={view}
                onChange={setView}
              />
            )}
            <Link to={pagePath('/allowlist')} className="mr-2 text-sm text-accent hover:underline">
              {t('nav.allowlist')}
            </Link>
            <NewJailButton hosts={hosts} />
            {bannable.length > 0 && (
              <Button variant="danger" size="icon" onClick={() => setBanning(true)}>
                {t('jails.banButton')}
              </Button>
            )}
          </>
        }
      >
        {tab === 'jails' && jails.data && list.length === 0 && <PanelEmpty>{t('jails.empty')}</PanelEmpty>}
        {cards && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {list.map((jail) => (
              <JailCard
                key={jail.name}
                hostId={hostId}
                jail={jail}
                color={colors(jail.name)}
                hours={hoursOf(jail.name)}
                canWrite={canWrite}
              />
            ))}
          </div>
        )}
        {tab === 'jails' && list.length > 0 && view === 'table' && (
          <Table
            flush
            columns={[
              t('jails.name'),
              t('jails.banned'),
              t('jails.totalBanned'),
              t('jails.failed'),
              t('jails.bantime'),
              t('jails.maxretry'),
              '',
            ]}
          >
            {list.map((jail) => (
              <JailRowView key={jail.name} hostId={hostId} jail={jail} canWrite={canWrite} />
            ))}
          </Table>
        )}
        {tab === 'attempts' && <Attempts hostIds={hosts.map((h) => h.id)} />}
        {tab === 'bans' && !bans.data && (
          <div className="p-4">
            <QueryStatus query={bans} />
          </div>
        )}
        {tab === 'bans' &&
          bans.data &&
          (bans.data.bans.length === 0 ? (
            <PanelEmpty>{t('jails.noBans')}</PanelEmpty>
          ) : (
            <BansTable
              flush
              hostId={hostId}
              bans={bans.data.bans}
              // fail2ban only unbans from a running jail
              canUnban={(ban) => canWrite && running.some((j) => j.name === ban.jail)}
            />
          ))}
      </TabPanel>
    </>
  );
}

export function JailsPage() {
  const { t } = useTranslation();
  const canWrite = useCanChangeFail2ban();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];

  return (
    <HostPage icon="jails" title={t('jails.title')} intro={t('jails.intro')} global>
      {(hostId) => (
        <Jails
          key={hostId}
          hostId={hostId}
          hosts={hostId === ALL_HOSTS ? hosts : hosts.filter((h) => h.id === hostId)}
          canWrite={canWrite}
        />
      )}
    </HostPage>
  );
}
