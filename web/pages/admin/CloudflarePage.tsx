import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  CloudflareEntry,
  CloudflareMethod,
  CloudflareRow,
  CloudflareSources,
  CloudflareState,
} from '../../../shared/cloudflare.ts';
import type { JailRow } from '../../../shared/fail2ban.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import { CodeBlock } from '../../components/CodeBlock.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Modal,
  Notice,
  SelectField,
  Table,
  TextField,
} from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { hostsQuery } from '../../hosts.ts';
import { notify } from '../../stores/notificationStore.ts';
import { SiteChecksCard } from '../SiteChecks.tsx';

const cloudflareKey = ['cloudflare'];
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

// The jails of every instance, none ticked at first
function SourcesField({
  value,
  onChange,
}: Readonly<{ value: CloudflareSources; onChange: (value: CloudflareSources) => void }>) {
  const { t } = useTranslation();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const lists = useQueries({
    queries: hosts.map((h) => ({
      queryKey: ['hosts', h.id, 'jails'],
      queryFn: () => api.get<{ jails: JailRow[] }>(`/hosts/${h.id}/jails`),
    })),
  });
  const jailsOf = (hostId: number) => value.find((s) => s.hostId === hostId)?.jails ?? [];
  const toggle = (hostId: number, jail: string, on: boolean) => {
    const jails = jailsOf(hostId).filter((j) => j !== jail);
    if (on) jails.push(jail);
    const others = value.filter((s) => s.hostId !== hostId);
    onChange(jails.length > 0 ? [...others, { hostId, jails }] : others);
  };
  return (
    <fieldset className="mb-4">
      <legend className="mb-1 text-sm text-muted">{t('cloudflare.sources')}</legend>
      <div className="max-h-64 space-y-3 overflow-y-auto rounded-md border border-border p-3">
        {hosts.map((h, i) => {
          // A jail chosen before and stopped since stays listed, or it could not be unticked
          const names = new Set([...(lists[i]?.data?.jails.map((j) => j.name) ?? []), ...jailsOf(h.id)]);
          return (
            <div key={h.id}>
              <p className="mb-1 text-sm font-medium">{h.name}</p>
              {lists[i]?.error && <p className="text-xs text-danger">{errorText(t, lists[i].error)}</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {[...names].map((jail) => (
                  <CheckboxField
                    key={jail}
                    label={jail}
                    checked={jailsOf(h.id).includes(jail)}
                    onChange={(e) => toggle(h.id, jail, e.target.checked)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-1 text-xs text-muted">{t('cloudflare.sourcesHint')}</p>
    </fieldset>
  );
}

function CreateForm({ onDone }: Readonly<{ onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('Cloudflare');
  const [method, setMethod] = useState<CloudflareMethod>('list');
  const [scope, setScope] = useState<'account' | 'zone'>('account');
  const [scopeId, setScopeId] = useState('');
  const [token, setToken] = useState('');
  const [listName, setListName] = useState('banviewr');
  const [sources, setSources] = useState<CloudflareSources>([]);
  const where = method === 'list' ? 'account' : scope;
  const create = useMutation({
    mutationFn: () => api.post('/cloudflare', { name, method, scope: where, scopeId, token, listName, sources }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cloudflareKey });
      notify('success', t('cloudflare.created', { name }));
      onDone();
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <TextField label={t('cloudflare.name')} value={name} onChange={(e) => setName(e.target.value)} required />
      <SelectField
        label={t('cloudflare.method')}
        hint={t(`cloudflare.methodHint.${method}`)}
        value={method}
        onChange={(e) => setMethod(e.target.value as CloudflareMethod)}
      >
        <option value="list">{t('cloudflare.methods.list')}</option>
        <option value="rules">{t('cloudflare.methods.rules')}</option>
      </SelectField>
      {method === 'rules' && (
        <SelectField
          label={t('cloudflare.scope')}
          value={scope}
          onChange={(e) => setScope(e.target.value as 'account' | 'zone')}
        >
          <option value="account">{t('cloudflare.scopes.account')}</option>
          <option value="zone">{t('cloudflare.scopes.zone')}</option>
        </SelectField>
      )}
      <TextField
        label={t(`cloudflare.scopeId.${where}`)}
        hint={t('cloudflare.scopeIdHint')}
        value={scopeId}
        onChange={(e) => setScopeId(e.target.value)}
        autoComplete="off"
        required
      />
      <TextField
        label={t('cloudflare.token')}
        hint={t(`cloudflare.tokenHint.${method === 'list' ? 'list' : where}`)}
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        autoComplete="off"
        required
      />
      {method === 'list' && (
        <TextField
          label={t('cloudflare.listName')}
          hint={t('cloudflare.listNameHint')}
          value={listName}
          onChange={(e) => setListName(e.target.value)}
          pattern="[a-z0-9_]{1,50}"
          required
        />
      )}
      <SourcesField value={sources} onChange={setSources} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t('cloudflare.create')}
        </Button>
      </div>
    </form>
  );
}

function EditForm({ target, onDone }: Readonly<{ target: CloudflareRow; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [sources, setSources] = useState(target.sources);
  const [token, setToken] = useState('');
  const save = useMutation({
    mutationFn: () => api.patch(`/cloudflare/${target.id}`, { sources, ...(token ? { token } : {}) }),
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
      <SourcesField value={sources} onChange={setSources} />
      <TextField
        label={t('cloudflare.newToken')}
        hint={t('cloudflare.newTokenHint')}
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        autoComplete="off"
      />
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

function TargetCard({ target }: Readonly<{ target: CloudflareRow }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const nameOf = useHostNames();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<'edit' | 'entries' | null>(null);
  const handlers = (done: string) => ({
    onSuccess: () => notify('success', t(done, { name: target.name })),
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: cloudflareKey }),
  });
  const path = `/cloudflare/${target.id}`;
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
  const busy = test.isPending || toggle.isPending || sync.isPending || remove.isPending;

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {target.name}
          <Badge>{t(`cloudflare.methods.${target.method}`)}</Badge>
          <Badge tone={target.enabled ? TONES[target.state] : 'neutral'}>
            {t(target.enabled ? `cloudflare.state.${target.state}` : 'cloudflare.off')}
          </Badge>
        </span>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          {t('cloudflare.summary', { count: target.blocked })}
          {target.skipped > 0 && ` ${t('cloudflare.skipped', { count: target.skipped })}`}
          {target.lastSyncAt && (
            <span className="text-muted"> {t('cloudflare.lastSync', { date: formatDate(target.lastSyncAt) })}</span>
          )}
        </p>
        <p className="text-muted">
          {target.sources.length === 0
            ? t('cloudflare.noSource')
            : target.sources.map((s) => `${nameOf(s.hostId)}: ${s.jails.join(', ')}`).join(' · ')}
        </p>
        <ErrorText>{target.lastError}</ErrorText>
        {target.silentHosts.length > 0 && (
          <Notice>{t('cloudflare.silent', { names: target.silentHosts.map(nameOf).join(', ') })}</Notice>
        )}
        {target.state === 'full' && <Notice>{t('cloudflare.fullText')}</Notice>}
        {target.enabled && target.state === 'held' && (
          <Notice>
            <p className="mb-2">{t('cloudflare.heldText', { count: target.held })}</p>
            <ConfirmButton
              size="sm"
              confirmLabel={t('common.confirm')}
              disabled={busy}
              onConfirm={() => sync.mutate(true)}
            >
              {t('cloudflare.release', { count: target.held })}
            </ConfirmButton>
          </Notice>
        )}
        {target.method === 'list' && (
          <details open={!target.enabled}>
            <summary className="cursor-pointer text-muted">{t('cloudflare.ruleTitle')}</summary>
            <p className="my-1">{t('cloudflare.ruleText')}</p>
            <CodeBlock label={t('cloudflare.expression')} code={`ip.src in $${target.listName}`} />
          </details>
        )}
        {!target.enabled && target.blocked > 0 && <p className="text-muted">{t('cloudflare.pausedText')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={target.enabled ? 'on' : 'primary'}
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
          <Button size="sm" variant="secondary" onClick={() => setOpen('entries')}>
            {t('cloudflare.entries')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setOpen('edit')}>
            {t('cloudflare.edit')}
          </Button>
          <ConfirmButton
            size="sm"
            confirmLabel={t('cloudflare.removeConfirm')}
            disabled={busy}
            onConfirm={() => remove.mutate(false)}
          >
            {t('common.delete')}
          </ConfirmButton>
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
        </div>
      </div>
      <Modal
        open={open === 'edit'}
        title={t('cloudflare.editTitle', { name: target.name })}
        size="lg"
        onClose={() => setOpen(null)}
      >
        <EditForm target={target} onDone={() => setOpen(null)} />
      </Modal>
      <Modal open={open === 'entries'} title={t('cloudflare.entries')} size="xl" onClose={() => setOpen(null)}>
        <Entries target={target} />
      </Modal>
    </Card>
  );
}

export function CloudflarePage() {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: cloudflareKey,
    queryFn: () => api.get<{ targets: CloudflareRow[] }>('/cloudflare'),
    // One round a minute on the server
    refetchInterval: 30_000,
  });
  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Cloudflare</h1>
        <Button onClick={() => setCreating(true)}>{t('cloudflare.add')}</Button>
      </div>
      <p className="text-sm text-muted">{t('cloudflare.intro')}</p>
      <Notice tone="accent" dismiss="cloudflare.privacy">
        {t('cloudflare.privacy')}
      </Notice>
      <QueryStatus query={list} />
      {list.data?.targets.length === 0 && <p className="text-sm text-muted">{t('cloudflare.empty')}</p>}
      {list.data?.targets.map((target) => (
        <TargetCard key={target.id} target={target} />
      ))}
      <SiteChecksCard />
      <Modal open={creating} title={t('cloudflare.add')} size="lg" onClose={() => setCreating(false)}>
        <CreateForm onDone={() => setCreating(false)} />
      </Modal>
    </div>
  );
}
