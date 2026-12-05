import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type JailSettings, type JailSettingsChange, type JailStatus, USEDNS } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Modal,
  SelectField,
  TextField,
} from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery, useHostWritable } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import { FilterTester } from './FilterTester.tsx';
import { formatDuration } from './JailsPage.tsx';

const route = getRouteApi('/app/hosts/$hostId/jails/$jail');
type SettingsResult = { settings: JailSettings; persistable: boolean };
const settingsKey = (hostId: number, jail: string) => ['hosts', hostId, 'jails', jail, 'settings'];

const UNITS = [
  { id: 'm', seconds: 60 },
  { id: 'h', seconds: 3600 },
  { id: 'd', seconds: 86400 },
] as const;
type Unit = (typeof UNITS)[number]['id'];

// The largest unit that divides it: 3600 -> 1 h, 5400 -> 90 min
function split(seconds: number): { amount: string; unit: Unit } {
  for (const u of [...UNITS].reverse()) {
    if (seconds >= u.seconds && seconds % u.seconds === 0) return { amount: String(seconds / u.seconds), unit: u.id };
  }
  return { amount: String(Math.max(1, Math.round(seconds / 60))), unit: 'm' };
}

// A number and a unit; bantime also offers "permanent" (-1)
function DurationField({
  label,
  value,
  onChange,
  permanent,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (seconds: number) => void;
  permanent?: boolean;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const forever = value < 0;
  const { amount, unit } = split(forever ? 3600 : value);
  const seconds = (a: string, u: Unit) => Math.max(1, Number(a) || 0) * (UNITS.find((x) => x.id === u)?.seconds ?? 60);
  return (
    <div className="mb-4">
      <span className="mb-1 block text-sm text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={1}
          className="w-24 rounded-md border border-border bg-bg0 px-2 py-1.5 text-sm"
          aria-label={label}
          value={forever ? '' : amount}
          disabled={disabled || forever}
          onChange={(e) => onChange(seconds(e.target.value, unit))}
        />
        <select
          className="rounded-md border border-border bg-bg0 px-2 py-1.5 text-sm"
          aria-label={t('jail.unit')}
          value={unit}
          disabled={disabled || forever}
          onChange={(e) => onChange(seconds(amount, e.target.value as Unit))}
        >
          {UNITS.map((u) => (
            <option key={u.id} value={u.id}>
              {t(`jail.units.${u.id}`)}
            </option>
          ))}
        </select>
        {permanent && (
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={forever}
              disabled={disabled}
              onChange={(e) => onChange(e.target.checked ? -1 : 3600)}
            />
            {t('jails.permanent')}
          </label>
        )}
      </div>
    </div>
  );
}

// Incremental bans and usedns, when the instance reports them (fail2ban 0.11+, agent 0.31.0+)
type Extras = { increment: boolean; factor: string; maxtime: number | null; usedns: string };
const WEEK = 7 * 86400;
const extrasOf = (s: JailSettings): Extras => ({
  increment: s.increment ?? false,
  factor: String(s.factor ?? 1),
  maxtime: s.maxtime ?? null,
  usedns: s.usedns ?? 'warn',
});
function extrasChange(s: JailSettings, e: Extras): Partial<JailSettingsChange> {
  if (s.increment === undefined) return {};
  const usedns = USEDNS.find((v) => v === e.usedns);
  return {
    ...(e.increment !== s.increment && { increment: e.increment }),
    ...(Number(e.factor) !== (s.factor ?? 1) && { factor: Number(e.factor) }),
    ...(e.maxtime !== null && e.maxtime !== (s.maxtime ?? null) && { maxtime: e.maxtime }),
    ...(usedns && usedns !== s.usedns && { usedns }),
  };
}

function ExtraFields({
  value,
  onChange,
  disabled,
}: Readonly<{ value: Extras; onChange: (e: Extras) => void; disabled: boolean }>) {
  const { t } = useTranslation();
  const set = (part: Partial<Extras>) => onChange({ ...value, ...part });
  return (
    <fieldset className="mb-4 rounded-md border border-border px-3 pt-2">
      <legend className="px-1 text-sm text-muted">{t('jail.incrementTitle')}</legend>
      <CheckboxField
        label={t('jail.increment')}
        checked={value.increment}
        disabled={disabled}
        onChange={(e) => set({ increment: e.target.checked })}
      />
      <p className="mb-3 text-xs text-muted">{t('jail.incrementHint')}</p>
      {value.increment && (
        <>
          <TextField
            label="bantime.factor"
            hint={t('jail.factorHint')}
            type="number"
            min={1}
            max={100}
            step={0.1}
            value={value.factor}
            onChange={(e) => set({ factor: e.target.value })}
            disabled={disabled}
          />
          <DurationField
            label="bantime.maxtime"
            value={value.maxtime ?? WEEK}
            onChange={(maxtime) => set({ maxtime })}
            disabled={disabled}
          />
          {value.maxtime === null && <p className="-mt-3 mb-3 text-xs text-muted">{t('jail.maxtimeNone')}</p>}
        </>
      )}
      <SelectField
        label="usedns"
        hint={t('jail.usednsHint')}
        value={value.usedns}
        onChange={(e) => set({ usedns: e.target.value })}
        disabled={disabled}
      >
        {USEDNS.map((v) => (
          <option key={v} value={v}>
            {t(`jail.usedns.${v}`)}
          </option>
        ))}
      </SelectField>
    </fieldset>
  );
}

function SettingsCard({
  hostId,
  jail,
  data,
  canEdit,
}: {
  hostId: number;
  jail: string;
  data: SettingsResult;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [bantime, setBantime] = useState(data.settings.bantime);
  const [findtime, setFindtime] = useState(data.settings.findtime);
  const [maxretry, setMaxretry] = useState(String(data.settings.maxretry));
  const [extras, setExtras] = useState(extrasOf(data.settings));
  const change = {
    ...(bantime !== data.settings.bantime && { bantime }),
    ...(findtime !== data.settings.findtime && { findtime }),
    ...(Number(maxretry) !== data.settings.maxretry && { maxretry: Number(maxretry) }),
    ...extrasChange(data.settings, extras),
  };
  const save = useMutation({
    mutationFn: () =>
      api.patch<{ settings: JailSettings; persisted: boolean }>(`/hosts/${hostId}/jails/${jail}/settings`, change),
    onSuccess: ({ settings, persisted }) => {
      queryClient.setQueryData(settingsKey(hostId, jail), { ...data, settings });
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId, 'jails'], exact: true });
      notify(persisted ? 'success' : 'warning', t(persisted ? 'jail.saved' : 'jail.appliedOnly'));
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <Card title={t('jail.settingsTitle')}>
      <form onSubmit={submit}>
        <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
        <DurationField label="bantime" value={bantime} onChange={setBantime} permanent disabled={!canEdit} />
        <DurationField label="findtime" value={findtime} onChange={setFindtime} disabled={!canEdit} />
        <TextField
          label="maxretry"
          type="number"
          min={1}
          max={1000}
          value={maxretry}
          onChange={(e) => setMaxretry(e.target.value)}
          disabled={!canEdit}
        />
        {data.settings.increment !== undefined && (
          <ExtraFields value={extras} onChange={setExtras} disabled={!canEdit} />
        )}
        <p className="mb-3 text-xs text-muted">
          {t('jail.settingsHint', {
            maxretry: data.settings.maxretry,
            findtime: formatDuration(t, data.settings.findtime),
            bantime: formatDuration(t, data.settings.bantime),
          })}
        </p>
        {canEdit && (
          <Button type="submit" disabled={save.isPending || Object.keys(change).length === 0}>
            {t('jail.save')}
          </Button>
        )}
      </form>
    </Card>
  );
}

function IgnoreCard({
  hostId,
  jail,
  data,
  canEdit,
}: {
  hostId: number;
  jail: string;
  data: SettingsResult;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [entry, setEntry] = useState('');
  const [adding, setAdding] = useState(false);
  const change = useMutation({
    mutationFn: (body: { ignoreipAdd?: string[]; ignoreipRemove?: string[] }) =>
      api.patch<{ settings: JailSettings; persisted: boolean }>(`/hosts/${hostId}/jails/${jail}/settings`, body),
    onSuccess: ({ settings, persisted }, body) => {
      queryClient.setQueryData(settingsKey(hostId, jail), { ...data, settings });
      if (body.ignoreipAdd) {
        setEntry('');
        setAdding(false);
      }
      notify(persisted ? 'success' : 'warning', t(persisted ? 'jail.saved' : 'jail.appliedOnly'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    change.mutate({ ignoreipAdd: [entry.trim()] });
  }

  return (
    <Card title={t('jail.ignoreTitle')}>
      <p className="mb-3 text-sm text-muted">{t('jail.ignoreIntro')}</p>
      {data.settings.ignoreip.length === 0 ? (
        <p className="mb-3 text-sm text-muted">{t('jail.ignoreEmpty')}</p>
      ) : (
        <ul className="mb-3 space-y-1.5">
          {data.settings.ignoreip.map((ip) => (
            <li key={ip} className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm">{ip}</span>
              {canEdit && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ ignoreipRemove: [ip] })}
                >
                  {t('manual.remove')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <Button size="sm" onClick={() => setAdding(true)}>
          {t('jail.ignoreAddButton')}
        </Button>
      )}
      <Modal open={adding} title={t('jail.ignoreAdd')} onClose={() => setAdding(false)}>
        <form onSubmit={submit}>
          <TextField
            label={t('jail.ignoreEntry')}
            hint={t('jail.ignoreEntryHint')}
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            placeholder="192.168.1.0/24"
            maxLength={64}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={change.isPending || !entry.trim()}>
              {t('manual.add')}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

function BansCard({
  hostId,
  jail,
  status,
  canUnban,
}: {
  hostId: number;
  jail: string;
  status: JailStatus;
  canUnban: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const unbanAll = useMutation({
    mutationFn: () => api.post<{ unbanned: number }>(`/hosts/${hostId}/jails/${jail}/unban-all`),
    onSuccess: ({ unbanned }) => notify('success', t('jail.unbannedAll', { count: unbanned })),
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['hosts', hostId] }),
  });
  return (
    <Card title={t('jail.bansTitle')}>
      <div className="flex flex-wrap items-center gap-6">
        <span className="flex flex-col">
          <span className="text-xs text-muted">{t('jails.bannedNow')}</span>
          <span className="text-2xl font-semibold tabular-nums">{status.currentlyBanned}</span>
        </span>
        <span className="flex flex-col">
          <span className="text-xs text-muted">{t('jail.failedNow')}</span>
          <span className="text-2xl font-semibold tabular-nums">{status.currentlyFailed}</span>
        </span>
        <span className="flex flex-col">
          <span className="text-xs text-muted">{t('jail.totalBanned')}</span>
          <span className="text-2xl font-semibold tabular-nums">{status.totalBanned}</span>
        </span>
      </div>
      {canUnban && status.currentlyBanned > 0 && (
        <div className="mt-4">
          <ConfirmButton
            size="sm"
            confirmLabel={t('jail.unbanAllConfirm', { count: status.currentlyBanned })}
            onConfirm={() => unbanAll.mutate()}
            disabled={unbanAll.isPending}
          >
            {t('jail.unbanAll')}
          </ConfirmButton>
        </div>
      )}
    </Card>
  );
}

// One jail: what fail2ban runs it with, its ignore list, its bans, and a filter test
export function JailPage() {
  const { t } = useTranslation();
  const { hostId: param, jail } = route.useParams();
  const hostId = Number(param);
  const host = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId);
  const isAdmin = useCanChangeFail2ban('admin');
  const isOperator = useCanChangeFail2ban();
  const banWritable = useHostWritable(hostId);
  const configWritable = useHostWritable(hostId, 'config');
  const status = useQuery({
    queryKey: ['hosts', hostId, 'jails', jail, 'status'],
    queryFn: () => api.get<{ jail: JailStatus }>(`/hosts/${hostId}/jails/${jail}`),
    refetchInterval: 15_000,
  });
  const settings = useQuery({
    queryKey: settingsKey(hostId, jail),
    queryFn: () => api.get<SettingsResult>(`/hosts/${hostId}/jails/${jail}/settings`),
  });
  // An agent changes settings only with AGENT_WRITE=true on its machine
  const canEdit = isAdmin && configWritable;

  return (
    <div className="page space-y-4">
      <div>
        <Link to="/jails" className="text-sm text-accent hover:underline">
          ← {t('nav.jails')}
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xl font-semibold">
          {jail}
          {status.data && <Badge tone="ok">{t('jails.running')}</Badge>}
        </h1>
        {host && <p className="text-sm text-muted">{t('ip.onInstance', { name: host.name })}</p>}
      </div>
      <ErrorText>{status.error && errorText(t, status.error)}</ErrorText>
      {settings.data && !settings.data.persistable && canEdit && (
        <p className="rounded-md border border-border bg-bg1 p-3 text-sm text-muted">{t('jail.notPersistable')}</p>
      )}
      <div className="masonry">
        {status.data && (
          <BansCard hostId={hostId} jail={jail} status={status.data.jail} canUnban={isOperator && banWritable} />
        )}
        {settings.error && (
          <Card title={t('jail.settingsTitle')}>
            <ErrorText>{errorText(t, settings.error)}</ErrorText>
          </Card>
        )}
        {settings.data && (
          <SettingsCard
            key={JSON.stringify(settings.data.settings)}
            hostId={hostId}
            jail={jail}
            data={settings.data}
            canEdit={canEdit}
          />
        )}
        {settings.data && <IgnoreCard hostId={hostId} jail={jail} data={settings.data} canEdit={canEdit} />}
        {host?.mode !== 'agent' && <FilterTester hostId={hostId} jail={jail} />}
      </div>
    </div>
  );
}
