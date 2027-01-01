import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CloudflareEntry, CloudflareRow, CloudflareState } from '../../../shared/cloudflare.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import type { GuideAt } from '../../components/CloudflareGuide.tsx';
import { Switch } from '../../components/fields.tsx';
import { HostTag } from '../../components/HostTag.tsx';
import { NavIcon } from '../../components/NavIcon.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { SettingFields, SettingRow, SettingsCard } from '../../components/settings.tsx';
import { Badge, Button, ConfirmButton, ErrorText, Modal, Notice, Table, TextField } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { hostsQuery } from '../../hosts.ts';
import { notify } from '../../stores/notificationStore.ts';
import { FORM_GRID, SourcesField } from './CloudflareSources.tsx';

export const cloudflareKey = ['cloudflare'];
const TONES: Record<CloudflareState, 'neutral' | 'ok' | 'warn' | 'danger'> = {
  never: 'neutral',
  ok: 'ok',
  held: 'warn',
  full: 'warn',
  waiting: 'warn',
  error: 'danger',
};

function useHostNames() {
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  return (id: number) => hosts.find((h) => h.id === id)?.name ?? `#${id}`;
}

function useActions(target: CloudflareRow) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const path = `/cloudflare/${target.id}`;
  const handlers = (done: string) => ({
    onSuccess: () => notify('success', t(done, { name: target.name })),
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: cloudflareKey }),
  });
  const test = useMutation({ mutationFn: () => api.post(`${path}/test`), ...handlers('cloudflare.tested') });
  const toggle = useMutation({
    mutationFn: () => api.patch(path, { enabled: !target.enabled }),
    ...handlers(target.enabled ? 'cloudflare.paused' : 'cloudflare.started'),
  });
  const sync = useMutation({
    mutationFn: (confirm: boolean) => api.post(`${path}/sync`, { confirm }),
    ...handlers('cloudflare.synced'),
  });
  const remove = useMutation({
    mutationFn: (keep: boolean) => api.delete(`${path}${keep ? '?keep=1' : ''}`),
    ...handlers('cloudflare.removed'),
  });
  const all = [test, toggle, sync, remove];
  return {
    test,
    toggle,
    sync,
    remove,
    busy: all.some((m) => m.isPending),
  };
}
type Actions = ReturnType<typeof useActions>;

// Shown only when something is wrong, or left to do
function Problems({ target, actions }: Readonly<{ target: CloudflareRow; actions: Actions }>) {
  const { t } = useTranslation();
  const nameOf = useHostNames();
  return (
    <div className="space-y-2 text-sm empty:hidden">
      <ErrorText>{target.lastError}</ErrorText>
      {target.silentHosts.length > 0 && (
        <Notice>{t('cloudflare.silent', { names: target.silentHosts.map(nameOf).join(', ') })}</Notice>
      )}
      {target.cappedHosts.length > 0 && (
        <Notice>{t('cloudflare.capped', { names: target.cappedHosts.map(nameOf).join(', ') })}</Notice>
      )}
      {target.enabled && target.state === 'waiting' && <Notice tone="accent">{t('cloudflare.waitingText')}</Notice>}
      {target.state === 'full' && <Notice>{t('cloudflare.fullText')}</Notice>}
      {target.enabled && target.state === 'held' && (
        <Notice>
          <p className="mb-2">{t('cloudflare.heldText', { count: target.held })}</p>
          <ConfirmButton
            size="sm"
            confirmLabel={t('common.confirm')}
            disabled={actions.busy}
            onConfirm={() => actions.sync.mutate(true)}
          >
            {t('cloudflare.release', { count: target.held })}
          </ConfirmButton>
        </Notice>
      )}
      {target.method === 'list' && !target.enabled && <Notice tone="accent">{t('cloudflare.ruleText')}</Notice>}
      {!target.enabled && target.blocked > 0 && <p className="text-muted">{t('cloudflare.pausedText')}</p>}
    </div>
  );
}

// What acts at once, without Save
function Running({
  target,
  actions,
  onGuide,
}: Readonly<{ target: CloudflareRow; actions: Actions; onGuide: (at: GuideAt) => void }>) {
  const { t } = useTranslation();
  const { test, toggle, sync, remove, busy } = actions;
  const id = useId();
  return (
    <SettingsCard title={t('cloudflare.atOnce')}>
      <SettingRow
        label={
          <>
            {t('cloudflare.sending')}
            <Badge tone={target.enabled ? TONES[target.state] : 'neutral'}>
              {t(target.enabled ? `cloudflare.state.${target.state}` : 'cloudflare.off')}
            </Badge>
          </>
        }
        hint={t(target.sources.length === 0 ? 'cloudflare.noSource' : 'cloudflare.sendingHint')}
        htmlFor={id}
      >
        <Switch
          id={id}
          checked={target.enabled}
          disabled={busy || (!target.enabled && target.sources.length === 0)}
          onChange={() => toggle.mutate()}
        />
      </SettingRow>
      <div className="flex flex-wrap gap-2 px-5 py-4">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => test.mutate()}>
          {t(test.isPending ? 'cloudflare.testing' : 'cloudflare.test')}
        </Button>
        {target.enabled && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => sync.mutate(false)}>
            {t('cloudflare.syncNow')}
          </Button>
        )}
        {target.method === 'list' && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onGuide({ step: 'rule', kind: 'list', listName: target.listName })}
          >
            {t('cloudflare.ruleOpen')}
          </Button>
        )}
      </div>
      <SettingRow label={t('cloudflare.removeTitle')} hint={t('cloudflare.removeHint')}>
        <div className="flex flex-wrap gap-2">
          {remove.error && (
            <ConfirmButton
              size="sm"
              confirmLabel={t('common.confirm')}
              disabled={busy}
              onConfirm={() => remove.mutate(true)}
            >
              {t('cloudflare.removeKeep')}
            </ConfirmButton>
          )}
          <ConfirmButton
            size="sm"
            confirmLabel={t('cloudflare.removeConfirm')}
            disabled={busy}
            onConfirm={() => remove.mutate(false)}
          >
            {t('common.delete')}
          </ConfirmButton>
        </div>
      </SettingRow>
    </SettingsCard>
  );
}

function EditForm({
  target,
  actions,
  onGuide,
  onDone,
}: Readonly<{ target: CloudflareRow; actions: Actions; onGuide: (at: GuideAt) => void; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState(target.name);
  const [sources, setSources] = useState(target.sources);
  // null: the token stays. Its field only shows when asked for, or browsers fill in a saved password
  const [token, setToken] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/cloudflare/${target.id}`, { name, sources, ...(token === null ? {} : { token }) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cloudflareKey });
      notify('success', t('cloudflare.updated', { name }));
      onDone();
    },
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <div className={FORM_GRID}>
        <div className="space-y-5">
          <SettingsCard title={t('cloudflare.connection')}>
            <SettingFields>
              <TextField
                label={t('cloudflare.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="max-w-72"
                maxLength={64}
                required
              />
            </SettingFields>
            <SettingRow label={t('cloudflare.method')}>
              <span className="text-sm">{t(`cloudflare.methods.${target.method}`)}</span>
              {target.method === 'list' && <span className="ml-2 font-mono text-muted text-sm">{target.listName}</span>}
            </SettingRow>
            <SettingRow label={t('cloudflare.token')} hint={t('cloudflare.tokenKept')}>
              <Button variant="secondary" size="sm" onClick={() => setToken(token === null ? '' : null)}>
                {t(token === null ? 'cloudflare.changeToken' : 'cloudflare.keepToken')}
              </Button>
            </SettingRow>
            {token !== null && (
              <SettingFields>
                <TextField
                  label={t('cloudflare.newToken')}
                  hint={t('cloudflare.newTokenHint')}
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </SettingFields>
            )}
          </SettingsCard>
          <Running target={target} actions={actions} onGuide={onGuide} />
          {target.skipped > 0 && (
            <p className="text-muted text-xs">{t('cloudflare.skipped', { count: target.skipped })}</p>
          )}
        </div>
        <SourcesField value={sources} onChange={setSources} />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

function Entries({ target }: Readonly<{ target: CloudflareRow }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const nameOf = useHostNames();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: [...cloudflareKey, target.id, 'entries'],
    queryFn: () => api.get<{ entries: CloudflareEntry[] }>(`/cloudflare/${target.id}/entries`),
  });
  const unblock = useMutation({
    mutationFn: (entry: string) => api.post(`/cloudflare/${target.id}/unblock`, { entry }),
    onSuccess: (_done, entry) => notify('success', t('cloudflare.unblocked', { entry })),
    onError: (err) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: cloudflareKey }),
  });
  return (
    <div className="space-y-3">
      <QueryStatus query={list} />
      {list.data?.entries.length === 0 && <p className="text-sm text-muted">{t('cloudflare.noEntries')}</p>}
      {list.data && list.data.entries.length > 0 && (
        <Table columns={[t('cloudflare.address'), t('cloudflare.from'), t('cloudflare.sentAt'), '']}>
          {list.data.entries.map((e) => (
            <tr key={e.entry}>
              <td className="font-mono text-xs">{e.entry}</td>
              <td>{e.sources.map((s) => `${nameOf(s.hostId)}/${s.jail}`).join(', ')}</td>
              <td className="text-muted">{formatDate(e.sentAt)}</td>
              <td>
                <ConfirmButton
                  size="sm"
                  confirmLabel={t('common.confirm')}
                  disabled={unblock.isPending || !target.enabled}
                  onConfirm={() => unblock.mutate(e.entry)}
                >
                  {t('cloudflare.unblock')}
                </ConfirmButton>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

// One connection, only what is worth a look: its state, what it blocks, from where. The rest is behind Edit
export function TargetCard({ target, onGuide }: Readonly<{ target: CloudflareRow; onGuide: (at: GuideAt) => void }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const [open, setOpen] = useState<'edit' | 'entries' | null>(null);
  const actions = useActions(target);
  const tone = target.enabled ? TONES[target.state] : 'neutral';

  return (
    <section className="space-y-4 rounded-md border border-border bg-bg1 p-5">
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <NavIcon name="cloud" size={26} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold text-lg">
            {target.name}
            <Badge tone={tone}>{t(target.enabled ? `cloudflare.state.${target.state}` : 'cloudflare.off')}</Badge>
          </h2>
          <p className="text-sm text-muted">
            {t('cloudflare.lastLabel')} : {target.lastSyncAt ? formatDate(target.lastSyncAt) : t('cloudflare.notYet')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen('entries')}
          className="rounded-lg px-4 py-1 text-right hover:bg-bg2"
        >
          <span className="block font-semibold text-2xl tabular-nums leading-tight">{target.blocked}</span>
          <span className="text-xs text-accent">{t('cloudflare.blockedLabel')}</span>
        </button>
        <div className="flex gap-2">
          {!target.enabled && (
            <Button disabled={actions.busy || target.sources.length === 0} onClick={() => actions.toggle.mutate()}>
              {t('cloudflare.start')}
            </Button>
          )}
          <Button variant="secondary" onClick={() => setOpen('edit')}>
            {t('cloudflare.edit')}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-border border-t pt-4 text-sm">
        <span className="text-muted">{t('cloudflare.sourcesLabel')}</span>
        {target.sources.length === 0 && t('cloudflare.noSource')}
        {target.sources.map((s) => (
          <span key={s.hostId} className="inline-flex items-center gap-2" title={s.jails.join(', ')}>
            <HostTag hostId={s.hostId} />
            {t('cloudflare.jailCount', { count: s.jails.length })}
          </span>
        ))}
      </div>
      <Problems target={target} actions={actions} />
      <Modal
        open={open === 'edit'}
        title={t('cloudflare.editTitle', { name: target.name })}
        size="full"
        onClose={() => setOpen(null)}
      >
        <EditForm target={target} actions={actions} onGuide={onGuide} onDone={() => setOpen(null)} />
      </Modal>
      <Modal open={open === 'entries'} title={t('cloudflare.entries')} size="xl" onClose={() => setOpen(null)}>
        <Entries target={target} />
      </Modal>
    </section>
  );
}
