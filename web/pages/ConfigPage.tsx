import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigFile } from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { HostSwitch } from '../components/HostSwitch.tsx';
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  ErrorText,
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

// One file: read-only for .conf and fail2ban's own files, editable for the .local files of a writable folder
function Editor({ hostId, file, isNew, onDone }: { hostId: number; file: Ref; isNew: boolean; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const canWrite = useCanChangeFail2ban('admin');
  const listing = queryClient.getQueryData<Listing>(filesKey(hostId));
  const listed = listing?.files.find((f) => f.dir === file.dir && f.name === file.name);
  const editable = canWrite && (isNew || (listed?.editable ?? false));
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
      <TextAreaField
        label={t('config.content')}
        hint={editable ? t(file.dir === 'jail.d' ? 'config.jailHint' : 'config.filterHint') : t('config.readOnlyHint')}
        rows={20}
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

function NewFile({ writable, onCreate }: { writable: Listing['writable']; onCreate: (file: Ref) => void }) {
  const { t } = useTranslation();
  const [dir, setDir] = useState(writable[0] ?? 'jail.d');
  const [name, setName] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    const base = name.trim().replace(/\.(local|conf)$/, '');
    onCreate({ dir, name: `${base}.local` });
    setName('');
  }
  return (
    <form onSubmit={submit} className="grid gap-x-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
      <SelectField label={t('config.folder')} value={dir} onChange={(e) => setDir(e.target.value as typeof dir)}>
        {writable.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </SelectField>
      <TextField
        label={t('config.newName')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        pattern="[A-Za-z0-9][\w.\-]{0,70}"
        placeholder="sshd"
        required
      />
      <div className="mb-4">
        <Button type="submit" variant="secondary">
          {t('config.create')}
        </Button>
      </div>
    </form>
  );
}

function HostConfig({ hostId }: { hostId: number }) {
  const { t } = useTranslation();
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
  const files = listing.data?.files ?? [];
  const writable = canWrite ? (listing.data?.writable ?? []) : [];
  const groups = ['', 'jail.d', 'filter.d'] as const;

  return (
    <div className="space-y-4">
      {agentOff && (
        <p className="rounded-md border border-border bg-bg1 p-3 text-sm text-muted">{t('config.agentOff')}</p>
      )}
      <ErrorText>{listing.error && errorText(t, listing.error)}</ErrorText>
      {listing.data && writable.length < 2 && canWrite && (
        <p className="text-sm text-muted">{t(agentReadOnly ? 'config.agentRead' : 'config.notWritable')}</p>
      )}
      {listing.data && (
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <Card title={t('config.files')}>
            {groups.map((dir) => {
              const inDir = files.filter((f) => f.dir === dir);
              if (inDir.length === 0) return null;
              return (
                <div key={dir || 'top'} className="mb-3">
                  {dir && <p className="mb-1 font-mono text-xs text-muted">{dir}/</p>}
                  <ul className="space-y-0.5 text-sm">
                    {inDir.map((f) => (
                      <li key={f.name}>
                        <button
                          type="button"
                          onClick={() => setOpen({ dir: f.dir, name: f.name, isNew: false })}
                          className={`w-full truncate rounded px-1 text-left font-mono hover:bg-bg2 ${
                            open?.dir === f.dir && open.name === f.name ? 'text-accent' : f.editable ? '' : 'text-muted'
                          }`}
                        >
                          {f.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {writable.length > 0 && <NewFile writable={writable} onCreate={(f) => setOpen({ ...f, isNew: true })} />}
          </Card>
          {open ? (
            <Editor
              key={`${open.dir}/${open.name}/${open.isNew}`}
              hostId={hostId}
              file={open}
              isNew={open.isNew && !files.some((f) => f.dir === open.dir && f.name === open.name)}
              onDone={() => setOpen(null)}
            />
          ) : (
            <p className="text-sm text-muted">{t('config.pick')}</p>
          )}
        </div>
      )}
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
