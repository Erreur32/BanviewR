import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CloudflareEntry, CloudflareRow, CloudflareState } from '../../../shared/cloudflare.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import type { GuideAt } from '../../components/CloudflareGuide.tsx';
import { HostTag } from '../../components/HostTag.tsx';
import { NavIcon } from '../../components/NavIcon.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { Badge, Button, ConfirmButton, ErrorText, Modal, Notice, Table, TextField } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { hostsQuery } from '../../hosts.ts';
import { notify } from '../../stores/notificationStore.ts';
import { SourcesField } from './CloudflareSources.tsx';

export const cloudflareKey = ['cloudflare'];
const TONES: Record<CloudflareState, 'neutral' | 'ok' | 'warn' | 'danger'> = {
  never: 'neutral',
  ok: 'ok',
  held: 'warn',
  full: 'warn',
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
function Connection({
  target,
  actions,
  onGuide,
}: Readonly<{ target: CloudflareRow; actions: Actions; onGuide: (at: GuideAt) => void }>) {
  const { t } = useTranslation();
  const { test, toggle, sync, remove, busy } = actions;
  return (
    <section className="mb-5 space-y-3 rounded-lg border border-border bg-bg0 p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge>{t(`cloudflare.methods.${target.method}`)}</Badge>
        {target.method === 'list' && <span className="font-mono text-muted">{target.listName}</span>}
        <Badge tone={target.enabled ? TONES[target.state] : 'neutral'}>
          {t(target.enabled ? `cloudflare.state.${target.state}` : 'cloudflare.off')}
        </Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={target.enabled ? 'secondary' : 'primary'}
          disabled={busy || (!target.enabled && target.sources.length === 0)}
          onClick={() => toggle.mutate()}
        >
          {t(target.enabled ? 'cloudflare.pause' : 'cloudflare.start')}
        </Button>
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
        <span className="ml-auto flex flex-wrap gap-2">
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
        </span>
      </div>
      {target.skipped > 0 && <p className="text-xs text-muted">{t('cloudflare.skipped', { count: target.skipped })}</p>}
    </section>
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
  const [sources, setSources] = useState(target.sources);
  // null: the token stays. Its field only shows when asked for, or browsers fill in a saved password
  const [token, setToken] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/cloudflare/${target.id}`, { sources, ...(token === null ? {} : { token }) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cloudflareKey });
      notify('success', t('cloudflare.updated', { name: target.name }));
      onDone();
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <Connection target={target} actions={actions} onGuide={onGuide} />
      <SourcesField value={sources} onChange={setSources} />
      {token === null ? (
        <p className="mb-4">
          <button type="button" className="text-sm text-accent hover:underline" onClick={() => setToken('')}>
            {t('cloudflare.changeToken')}
          </button>
        </p>
      ) : (
        <>
          <TextField
            label={t('cloudflare.newToken')}
            hint={t('cloudflare.newTokenHint')}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="new-password"
            required
          />
          <p className="-mt-2 mb-4">
            <button type="button" className="text-sm text-accent hover:underline" onClick={() => setToken(null)}>
              {t('cloudflare.keepToken')}
            </button>
          </p>
        </>
      )}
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
    <section className="space-y-4 rounded-xl border border-border bg-bg1 p-5">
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
        size="xl"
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
