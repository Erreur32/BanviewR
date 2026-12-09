import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigCopyResult, ConfigFile, SplitJailLocalResult } from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { HostSwitch } from '../components/HostSwitch.tsx';
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  ErrorText,
  Modal,
  SelectField,
  TextAreaField,
  TextField,
} from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

type Listing = { files: ConfigFile[]; writable: ('jail.d' | 'filter.d')[] };
type Ref = { dir: ConfigFile['dir']; name: string };

const filesKey = (hostId: number) => ['hosts', hostId, 'config', 'files'];
const pathOf = (f: Ref) => (f.dir ? `${f.dir}/${f.name}` : f.name);
const query = (f: Ref) => `dir=${encodeURIComponent(f.dir)}&name=${encodeURIComponent(f.name)}`;
// What a new file starts with, so the section and the keys read as an example
const TEMPLATES = {
  'jail.d': '[sshd]\nenabled = true\nmaxretry = 5\nfindtime = 10m\nbantime = 1h\n',
  'filter.d':
    '[INCLUDES]\nbefore = common.conf\n\n[Definition]\nfailregex = ^Failed password for .* from <HOST>\nignoreregex =\n',
};

// jail.local made editable: the plan first (what moves, what stays), then one write for all
function SplitJailLocal({ hostId, onClose }: Readonly<{ hostId: number; onClose: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const plan = useQuery({
    queryKey: ['hosts', hostId, 'config', 'split-plan'],
    queryFn: () => api.post<SplitJailLocalResult>(`/hosts/${hostId}/config/split-jail-local`, { apply: false }),
  });
  const movable = plan.data?.jails.filter((j) => j.skipped === null) ?? [];
  const apply = useMutation({
    mutationFn: () => api.post<SplitJailLocalResult>(`/hosts/${hostId}/config/split-jail-local`, { apply: true }),
    onSuccess: (res) => {
      notify('success', t('config.split.done', { count: res.written.length }));
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId, 'config'] });
      onClose();
    },
  });
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">{t('config.split.intro')}</p>
      <ErrorText>{(plan.error && errorText(t, plan.error)) || (apply.error && errorText(t, apply.error))}</ErrorText>
      {plan.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {plan.data && (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {plan.data.jails.map((j) => (
            <li key={j.jail} className="space-y-0.5 px-3 py-2">
              <p className="flex items-center gap-2">
                <span className="font-mono">{j.jail}</span>
                {j.skipped ? (
                  <Badge>{t(`config.split.skipped.${j.skipped}`)}</Badge>
                ) : (
                  <span className="font-mono text-xs text-muted">jail.d/{j.file}</span>
                )}
              </p>
              {j.keys.length > 0 && (
                <p className="text-xs text-muted">{t('config.split.keys', { keys: j.keys.join(', ') })}</p>
              )}
              {j.kept.length > 0 && (
                <p className="text-xs text-warn">{t('config.split.kept', { keys: j.kept.join(', ') })}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Button disabled={movable.length === 0 || apply.isPending} onClick={() => apply.mutate()}>
          {movable.length ? t('config.split.apply', { count: movable.length }) : t('config.split.none')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

// A jail.d or filter.d file copied to other instances; a jail brings the filters they lack
function CopyTo({ hostId, file, onClose }: Readonly<{ hostId: number; file: Ref; onClose: () => void }>) {
  const { t } = useTranslation();
  const others = (useQuery(hostsQuery).data?.hosts ?? []).filter((h) => h.id !== hostId);
  const [to, setTo] = useState<number[]>(others.map((h) => h.id));
  const [overwrite, setOverwrite] = useState(false);
  const [filters, setFilters] = useState(true);
  const copy = useMutation({
    mutationFn: () => api.post<ConfigCopyResult>('/config/copy', { from: { hostId, ...file }, to, overwrite, filters }),
  });
  const nameOf = (id: number) => others.find((h) => h.id === id)?.name ?? `#${id}`;
  const results = copy.data?.results;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">{t('config.copy.intro', { file: pathOf(file) })}</p>
      <ErrorText>{copy.error && errorText(t, copy.error)}</ErrorText>
      {results ? (
        <ul className="divide-y divide-border rounded-md border border-border">
          {results.map((r) => (
            <li key={r.hostId} className="space-y-1 px-3 py-2">
              <p className="flex items-center gap-2">
                <Badge tone={r.ok ? 'ok' : 'danger'}>{t(r.ok ? 'config.copy.ok' : 'config.copy.failed')}</Badge>
                <span className="font-medium">{nameOf(r.hostId)}</span>
              </p>
              {r.written.length > 0 && <p className="font-mono text-xs text-muted">{r.written.join(', ')}</p>}
              {r.error && <p className="text-xs text-danger">{r.error}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-md border border-border">
            {others.map((h) => (
              <li key={h.id} className="px-3 py-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={to.includes(h.id)}
                    onChange={(e) => setTo(e.target.checked ? [...to, h.id] : to.filter((id) => id !== h.id))}
                  />
                  {h.name}
                </label>
              </li>
            ))}
          </ul>
          {file.dir === 'jail.d' && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={filters} onChange={(e) => setFilters(e.target.checked)} />
              {t('config.copy.filters')}
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
            {t('config.copy.overwrite')}
          </label>
        </>
      )}
      <div className="flex gap-2">
        {!results && (
          <Button disabled={to.length === 0 || copy.isPending} onClick={() => copy.mutate()}>
            {t('config.copy.submit', { count: to.length })}
          </Button>
        )}
        <Button variant="secondary" onClick={onClose}>
          {t(results ? 'common.close' : 'common.cancel')}
        </Button>
      </div>
    </div>
  );
}

// One file: read-only for .conf and fail2ban's own files, editable for the .local files of a writable folder.
// jail.local and the .conf filters offer to become editable when the folder can be written.
function Editor({
  hostId,
  file,
  isNew,
  onDone,
  onOpen,
}: {
  hostId: number;
  file: Ref;
  isNew: boolean;
  onDone: () => void;
  onOpen: (file: Ref) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const canWrite = useCanChangeFail2ban('admin');
  const listing = queryClient.getQueryData<Listing>(filesKey(hostId));
  const listed = listing?.files.find((f) => f.dir === file.dir && f.name === file.name);
  const editable = canWrite && (isNew || (listed?.editable ?? false));
  const writable = canWrite ? (listing?.writable ?? []) : [];
  const canSplit = !editable && file.dir === '' && file.name === 'jail.local' && writable.includes('jail.d');
  const localTwin = file.name.replace(/\.conf$/, '.local');
  const canCopyFilter =
    !editable &&
    file.dir === 'filter.d' &&
    file.name.endsWith('.conf') &&
    writable.includes('filter.d') &&
    !listing?.files.some((f) => f.dir === 'filter.d' && f.name === localTwin);
  const [splitting, setSplitting] = useState(false);
  const [copying, setCopying] = useState(false);
  const instances = useQuery(hostsQuery).data?.hosts.length ?? 0;
  const canCopy = canWrite && !isNew && file.dir !== '' && instances > 1;
  const addToLibrary = useMutation({
    mutationFn: () => api.post('/config/templates', { from: { hostId, ...file } }),
    onSuccess: () => {
      notify(
        'success',
        t('library.added', { file: pathOf({ ...file, name: file.name.replace(/\.conf$/, '.local') }) }),
      );
      queryClient.invalidateQueries({ queryKey: ['config', 'templates'] });
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const content = useQuery({
    queryKey: ['hosts', hostId, 'config', 'file', file.dir, file.name],
    queryFn: () => api.get<{ content: string }>(`/hosts/${hostId}/config/file?${query(file)}`),
    enabled: !isNew,
  });
  const loaded = isNew ? TEMPLATES[file.dir as 'jail.d' | 'filter.d'] : content.data?.content;
  const [text, setText] = useState<string | null>(null);
  const value = text ?? loaded ?? '';
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['hosts', hostId, 'config'] });
  const save = useMutation({
    mutationFn: () => api.put(`/hosts/${hostId}/config/file`, { ...file, content: value }),
    onSuccess: () => {
      notify('success', t('config.saved', { file: pathOf(file) }));
      setText(null);
      refresh();
      if (isNew) onDone();
    },
  });
  const copyFilter = useMutation({
    mutationFn: () => api.post<{ name: string }>(`/hosts/${hostId}/config/filter-local`, { name: file.name }),
    onSuccess: async (res) => {
      notify('success', t('config.filterLocal.done', { file: `filter.d/${res.name}` }));
      await refresh();
      onOpen({ dir: 'filter.d', name: res.name });
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/hosts/${hostId}/config/file?${query(file)}`),
    onSuccess: () => {
      notify('success', t('config.removed', { file: pathOf(file) }));
      refresh();
      onDone();
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{pathOf(file)}</span>
          {!editable && <Badge>{t('config.readOnlyFile')}</Badge>}
        </span>
      }
    >
      <ErrorText>
        {(content.error && errorText(t, content.error)) || (save.error && errorText(t, save.error))}
      </ErrorText>
      {(canSplit || canCopyFilter) && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-border bg-bg2 px-3 py-2 text-sm">
          <span className="text-muted">{t(canSplit ? 'config.split.hint' : 'config.filterLocal.hint')}</span>
          <Button
            size="sm"
            disabled={copyFilter.isPending}
            onClick={() => (canSplit ? setSplitting(true) : copyFilter.mutate())}
          >
            {t(canSplit ? 'config.split.button' : 'config.filterLocal.button')}
          </Button>
        </div>
      )}
      {canWrite && !isNew && file.dir !== '' && (
        <div className="mb-3 flex flex-wrap gap-2">
          {canCopy && (
            <Button size="sm" variant="secondary" onClick={() => setCopying(true)}>
              {t('config.copy.button')}
            </Button>
          )}
          <Button size="sm" variant="secondary" disabled={addToLibrary.isPending} onClick={() => addToLibrary.mutate()}>
            {t('library.add')}
          </Button>
        </div>
      )}
      <Modal open={copying} title={t('config.copy.title', { file: pathOf(file) })} onClose={() => setCopying(false)}>
        {copying && <CopyTo hostId={hostId} file={file} onClose={() => setCopying(false)} />}
      </Modal>
      <Modal open={splitting} title={t('config.split.title')} onClose={() => setSplitting(false)}>
        <SplitJailLocal hostId={hostId} onClose={() => setSplitting(false)} />
      </Modal>
      <TextAreaField
        label={t('config.content')}
        hint={editable ? t(file.dir === 'jail.d' ? 'config.jailHint' : 'config.filterHint') : t('config.readOnlyHint')}
        rows={28}
        spellCheck={false}
        value={value}
        readOnly={!editable}
        onChange={(e) => setText(e.target.value)}
      />
      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={save.isPending || (text === null && !isNew)} onClick={() => save.mutate()}>
            {save.isPending ? t('config.saving') : t('config.save')}
          </Button>
          {text !== null && (
            <Button variant="secondary" onClick={() => setText(null)}>
              {t('config.revert')}
            </Button>
          )}
          {!isNew && (
            <ConfirmButton
              size="sm"
              confirmLabel={t('config.removeConfirm')}
              disabled={remove.isPending}
              onConfirm={() => remove.mutate()}
            >
              {t('config.remove')}
            </ConfirmButton>
          )}
        </div>
      )}
    </Card>
  );
}

function NewFile({ writable, onCreate }: Readonly<{ writable: Listing['writable']; onCreate: (file: Ref) => void }>) {
  const { t } = useTranslation();
  const [dir, setDir] = useState(writable[0] ?? 'jail.d');
  const [name, setName] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    const base = name.trim().replace(/\.(local|conf)$/, '');
    onCreate({ dir, name: `${base}.local` });
  }
  return (
    <form onSubmit={submit}>
      <SelectField label={t('config.folder')} value={dir} onChange={(e) => setDir(e.target.value as typeof dir)}>
        {writable.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </SelectField>
      <TextField
        label={t('config.newName')}
        hint={t('config.newHint')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        pattern="[A-Za-z0-9][\w.\-]{0,70}"
        placeholder="sshd"
        required
      />
      <Button type="submit">{t('config.create')}</Button>
    </form>
  );
}

const GROUPS = [
  { dir: '', label: 'config.groupMain', open: true },
  { dir: 'jail.d', label: 'jail.d/', open: true },
  { dir: 'filter.d', label: 'filter.d/', open: false },
] as const;

// One folder of the file panel, folded or not; a search shows every match whatever the fold
function FileGroup({
  label,
  files,
  startOpen,
  searching,
  current,
  onPick,
}: Readonly<{
  label: string;
  files: ConfigFile[];
  startOpen: boolean;
  searching: boolean;
  current: Ref | null;
  onPick: (file: ConfigFile) => void;
}>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const shown = open || searching;
  const editable = files.filter((f) => f.editable).length;
  return (
    <div className="border-border border-t first:border-t-0">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-bg2"
      >
        <span className="flex items-center gap-2 font-mono">
          <span
            aria-hidden="true"
            className={`inline-block text-muted transition-transform ${shown ? 'rotate-90' : ''}`}
          >
            ›
          </span>
          {label}
        </span>
        <span className="text-xs text-muted">
          {editable > 0 ? t('config.countEditable', { count: files.length, editable }) : files.length}
        </span>
      </button>
      {shown && (
        <ul className="pb-2">
          {files.map((f) => {
            const active = current?.dir === f.dir && current.name === f.name;
            return (
              <li key={f.name}>
                <button
                  type="button"
                  onClick={() => onPick(f)}
                  aria-current={active ? 'true' : undefined}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1 pl-7 text-left font-mono text-xs hover:bg-bg2 ${
                    active ? 'bg-bg2 text-accent' : f.editable ? 'text-text' : 'text-muted'
                  }`}
                >
                  <span className="truncate">{f.name}</span>
                  {f.editable && <span className="shrink-0 font-sans text-[10px] text-ok">{t('config.editable')}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function HostConfig({ hostId }: Readonly<{ hostId: number }>) {
  const { t, i18n } = useTranslation();
  const canWrite = useCanChangeFail2ban('admin');
  const host = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId);
  // An agent without AGENT_CONFIG refuses to show the files: say so instead of asking
  const agentOff = host?.mode === 'agent' && host.agent?.config !== true;
  // AGENT_CONFIG=read: the files are shown, changes are decided on the agent's machine
  const agentReadOnly = host?.mode === 'agent' && host.agent?.config === true && !host.agent.configWrite;
  const listing = useQuery({
    queryKey: filesKey(hostId),
    queryFn: () => api.get<Listing>(`/hosts/${hostId}/config/files`),
    enabled: host !== undefined && !agentOff,
  });
  const [open, setOpen] = useState<(Ref & { isNew: boolean }) | null>(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const files = listing.data?.files ?? [];
  const writable = canWrite ? (listing.data?.writable ?? []) : [];
  const needle = search.trim().toLowerCase();
  const matching = needle ? files.filter((f) => pathOf(f).toLowerCase().includes(needle)) : files;
  const count = (n: number) => n.toLocaleString(i18n.language);

  if (agentOff) {
    return <p className="rounded-md border border-border bg-bg1 p-4 text-sm text-muted">{t('config.agentOff')}</p>;
  }
  return (
    <div className="space-y-4">
      <ErrorText>{listing.error && errorText(t, listing.error)}</ErrorText>
      {listing.data && writable.length < 2 && canWrite && (
        <p className="rounded-md border border-border bg-bg1 px-4 py-3 text-sm text-muted">
          {t(agentReadOnly ? 'config.agentRead' : 'config.notWritable')}
        </p>
      )}
      {listing.data && (
        <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <aside
            aria-label={t('config.files')}
            className="overflow-hidden rounded-lg border border-border bg-bg1 lg:sticky lg:top-4"
          >
            <div className="space-y-2 border-border border-b p-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{t('config.files')}</h2>
                <span className="text-xs text-muted">{count(files.length)}</span>
              </div>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('config.searchFiles')}
                aria-label={t('config.searchFiles')}
                className="w-full rounded-md border border-border bg-bg0 px-2.5 py-1.5 text-sm outline-none focus:border-accent"
              />
              {writable.length > 0 && (
                <Button size="sm" className="w-full" onClick={() => setCreating(true)}>
                  {t('config.newButton')}
                </Button>
              )}
            </div>
            <div className="max-h-[calc(100vh-14rem)] overflow-y-auto">
              {GROUPS.map((g) => {
                const inDir = matching.filter((f) => f.dir === g.dir);
                if (inDir.length === 0) return null;
                return (
                  <FileGroup
                    key={g.dir || 'main'}
                    label={g.dir ? g.label : t(g.label)}
                    files={inDir}
                    startOpen={g.open}
                    searching={needle !== ''}
                    current={open}
                    onPick={(f) => setOpen({ dir: f.dir, name: f.name, isNew: false })}
                  />
                );
              })}
              {matching.length === 0 && (
                <p className="p-3 text-sm text-muted">{t(needle ? 'config.noMatch' : 'config.noFiles')}</p>
              )}
            </div>
          </aside>
          {open ? (
            <Editor
              key={`${open.dir}/${open.name}/${open.isNew}`}
              hostId={hostId}
              file={open}
              isNew={open.isNew && !files.some((f) => f.dir === open.dir && f.name === open.name)}
              onDone={() => setOpen(null)}
              onOpen={(f) => setOpen({ ...f, isNew: false })}
            />
          ) : (
            <div className="rounded-lg border border-border border-dashed p-8 text-center">
              <p className="text-sm">{t('config.pick')}</p>
              <p className="mt-2 text-xs text-muted">
                {t('config.summary', {
                  jail: count(files.filter((f) => f.dir === 'jail.d').length),
                  filter: count(files.filter((f) => f.dir === 'filter.d').length),
                })}
              </p>
            </div>
          )}
        </div>
      )}
      <Modal open={creating} title={t('config.newTitle')} onClose={() => setCreating(false)}>
        <NewFile
          writable={writable}
          onCreate={(f) => {
            setOpen({ ...f, isNew: true });
            setCreating(false);
          }}
        />
      </Modal>
    </div>
  );
}

export function ConfigPage() {
  const { t } = useTranslation();
  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('config.title')}</h1>
      <p className="text-sm text-muted">{t('config.intro')}</p>
      <HostSwitch>{(hostId) => <HostConfig key={hostId} hostId={hostId} />}</HostSwitch>
    </div>
  );
}
