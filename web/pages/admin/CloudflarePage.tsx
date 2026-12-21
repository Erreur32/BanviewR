import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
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
import { type JailKind, jailKind } from '../../cloudflareJails.ts';
import { CloudflareGuide, type GuideAt } from '../../components/CloudflareGuide.tsx';
import { NavIcon } from '../../components/NavIcon.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  Card,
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

// One jail to tick: a pill with its running bans, ticked = accent
function JailPill({
  jail,
  banned,
  checked,
  onChange,
}: Readonly<{ jail: string; banned: number | undefined; checked: boolean; onChange: (on: boolean) => void }>) {
  return (
    <label
      className={`flex cursor-pointer select-none items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors ${
        checked ? 'border-accent bg-accent/15 text-text' : 'border-border bg-bg0 text-muted hover:border-accent/60'
      }`}
    >
      <input type="checkbox" className="accent-accent" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="font-mono">{jail}</span>
      {banned !== undefined && <span className="text-xs tabular-nums text-muted">{banned}</span>}
    </label>
  );
}

const KIND_ORDER: JailKind[] = ['web', 'repeat', 'other'];

// The jails of every instance, none ticked at first, sorted by what Cloudflare can do with them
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
  const setJails = (current: CloudflareSources, hostId: number, jails: string[]) => {
    const others = current.filter((s) => s.hostId !== hostId);
    return jails.length > 0 ? [...others, { hostId, jails }] : others;
  };
  const toggle = (hostId: number, jail: string, on: boolean) => {
    const jails = jailsOf(hostId).filter((j) => j !== jail);
    if (on) jails.push(jail);
    onChange(setJails(value, hostId, jails));
  };
  // Every instance, its jails in groups; a jail chosen before and stopped since stays listed, or it
  // could not be unticked
  const groups = hosts.map((h, i) => {
    const rows = lists[i]?.data?.jails ?? [];
    const known = new Map(rows.map((j) => [j.name, j]));
    const names = [...new Set([...rows.map((j) => j.name), ...jailsOf(h.id)])].sort((a, b) => a.localeCompare(b));
    const byKind = Object.fromEntries(
      KIND_ORDER.map((kind) => [
        kind,
        names.filter((name) => jailKind(known.get(name) ?? { name, config: null }) === kind),
      ]),
    ) as Record<JailKind, string[]>;
    return { host: h, error: lists[i]?.error, known, byKind };
  });
  const advised = () =>
    groups.reduce(
      (acc, g) => setJails(acc, g.host.id, [...new Set([...jailsOf(g.host.id), ...g.byKind.web, ...g.byKind.repeat])]),
      value,
    );

  return (
    <fieldset className="mb-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <legend className="text-sm text-muted">{t('cloudflare.sources')}</legend>
        <Button size="sm" variant="secondary" onClick={() => onChange(advised())}>
          {t('cloudflare.pickAdvised')}
        </Button>
      </div>
      <div className="max-h-96 space-y-4 overflow-y-auto rounded-md border border-border bg-bg1 p-3">
        {groups.map(({ host, error, known, byKind }) => (
          <div key={host.id} className="space-y-2">
            {groups.length > 1 && <p className="text-sm font-semibold">{host.name}</p>}
            {error && <p className="text-xs text-danger">{errorText(t, error)}</p>}
            {KIND_ORDER.map((kind) => {
              const names = byKind[kind];
              if (names.length === 0) return null;
              const pills = (
                <div className="flex flex-wrap gap-2">
                  {names.map((jail) => (
                    <JailPill
                      key={jail}
                      jail={jail}
                      banned={known.get(jail)?.currentlyBanned}
                      checked={jailsOf(host.id).includes(jail)}
                      onChange={(on) => toggle(host.id, jail, on)}
                    />
                  ))}
                </div>
              );
              const ticked = names.filter((n) => jailsOf(host.id).includes(n)).length;
              if (kind === 'other') {
                // Closed unless one is ticked: Cloudflare never sees these services
                return (
                  <details key={kind} open={ticked > 0} className="rounded-md border border-border bg-bg0 p-2">
                    <summary className="cursor-pointer text-xs text-muted">
                      {t('cloudflare.kinds.other', { count: names.length })}
                    </summary>
                    <p className="my-2 text-xs text-muted">{t('cloudflare.kinds.otherHint')}</p>
                    {pills}
                  </details>
                );
              }
              return (
                <div key={kind}>
                  <p className="mb-1 text-xs text-muted">
                    {t(`cloudflare.kinds.${kind}`)} <Badge tone="ok">{t('cloudflare.kinds.advised')}</Badge>
                  </p>
                  {pills}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="mt-1 text-xs text-muted">{t('cloudflare.sourcesHint')}</p>
    </fieldset>
  );
}

function CreateForm({ onDone, onGuide }: Readonly<{ onDone: () => void; onGuide: (at: GuideAt) => void }>) {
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
  const tokenKind = method === 'list' ? 'list' : where;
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
        hint={t(`cloudflare.scopeIdHint.${where}`)}
        value={scopeId}
        onChange={(e) => setScopeId(e.target.value)}
        autoComplete="off"
        required
      />
      <TextField
        label={t('cloudflare.token')}
        hint={t(`cloudflare.tokenHint.${tokenKind}`)}
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        autoComplete="new-password"
        required
      />
      <p className="-mt-2 mb-4">
        <button
          type="button"
          className="text-sm text-accent hover:underline"
          onClick={() => onGuide({ step: 'token', kind: tokenKind, listName })}
        >
          {t('cloudflare.tokenHelp')}
        </button>
      </p>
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

function Fact({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="rounded-md border border-border bg-bg0 px-4 py-3">
      <dt className="mb-1 text-xs text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function TargetCard({ target, onGuide }: Readonly<{ target: CloudflareRow; onGuide: (at: GuideAt) => void }>) {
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
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label={t('cloudflare.blockedLabel')}>
            <span className="text-xl font-semibold">{target.blocked}</span>
          </Fact>
          <Fact label={t('cloudflare.lastLabel')}>
            {target.lastSyncAt ? formatDate(target.lastSyncAt) : t('cloudflare.notYet')}
          </Fact>
          <Fact label={t('cloudflare.sourcesLabel')}>
            {target.sources.length === 0 ? (
              t('cloudflare.noSource')
            ) : (
              <span className="flex flex-col gap-1">
                {target.sources.map((s) => (
                  <span key={s.hostId} className="flex flex-wrap items-center gap-1">
                    <span className="text-muted">{nameOf(s.hostId)}</span>
                    {s.jails.map((jail) => (
                      <Badge key={jail}>{jail}</Badge>
                    ))}
                  </span>
                ))}
              </span>
            )}
          </Fact>
        </dl>
        {target.skipped > 0 && (
          <p className="text-xs text-muted">{t('cloudflare.skipped', { count: target.skipped })}</p>
        )}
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
              disabled={busy}
              onConfirm={() => sync.mutate(true)}
            >
              {t('cloudflare.release', { count: target.held })}
            </ConfirmButton>
          </Notice>
        )}
        {target.method === 'list' && !target.enabled && <Notice tone="accent">{t('cloudflare.ruleText')}</Notice>}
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
          {target.method === 'list' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onGuide({ step: 'rule', kind: 'list', listName: target.listName })}
            >
              {t('cloudflare.ruleOpen')}
            </Button>
          )}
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
  const [guide, setGuide] = useState<GuideAt | null>(null);
  const openGuide = () => setGuide({ step: 'before', kind: 'list', listName: 'banviewr' });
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
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={openGuide}>
            {t('cloudflare.guide.button')}
          </Button>
          <Button onClick={() => setCreating(true)}>{t('cloudflare.add')}</Button>
        </div>
      </div>
      <p className="max-w-4xl text-sm text-muted">{t('cloudflare.intro')}</p>
      <Notice tone="accent" dismiss="cloudflare.privacy">
        {t('cloudflare.privacy')}
      </Notice>
      <QueryStatus query={list} />
      {list.data?.targets.length === 0 && (
        <section className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border bg-bg1 px-6 py-8 text-center">
          <NavIcon name="cloud" size={32} className="text-accent" />
          <h2 className="text-base font-semibold">{t('cloudflare.emptyTitle')}</h2>
          <p className="max-w-xl text-sm text-muted">{t('cloudflare.empty')}</p>
        </section>
      )}
      {list.data?.targets.map((target) => (
        <TargetCard key={target.id} target={target} onGuide={setGuide} />
      ))}
      <SiteChecksCard />
      <Modal open={creating} title={t('cloudflare.add')} size="lg" onClose={() => setCreating(false)}>
        <CreateForm onDone={() => setCreating(false)} onGuide={setGuide} />
      </Modal>
      {/* Last: opened from the form, it comes on top of it */}
      <CloudflareGuide at={guide} onClose={() => setGuide(null)} />
    </div>
  );
}
