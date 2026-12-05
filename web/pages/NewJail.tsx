import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigFile } from '../../shared/config.ts';
import type { JailCreate } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { DurationField } from '../components/DurationField.tsx';
import { Button, ErrorText, Modal, Segmented, SelectField, TextAreaField, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { useHostWritable } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

type Listing = { files: ConfigFile[]; writable: string[] };

// filter.d's filters by name, .conf and .local together
export const filterNames = (files: ConfigFile[]) =>
  [...new Set(files.filter((f) => f.dir === 'filter.d').map((f) => f.name.replace(/\.(conf|local)$/, '')))].sort(
    (a, b) => (a < b ? -1 : 1),
  );

function NewJailForm({ hostId, onDone }: Readonly<{ hostId: number; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const listing = useQuery({
    queryKey: ['hosts', hostId, 'config', 'files'],
    queryFn: () => api.get<Listing>(`/hosts/${hostId}/config/files`),
  });
  const filters = filterNames(listing.data?.files ?? []);
  const [name, setName] = useState('');
  const [source, setSource] = useState<'existing' | 'new'>('existing');
  const [filter, setFilter] = useState('');
  const [failregex, setFailregex] = useState('');
  const [logpath, setLogpath] = useState('');
  const [port, setPort] = useState('');
  const [maxretry, setMaxretry] = useState('5');
  const [findtime, setFindtime] = useState(600);
  const [bantime, setBantime] = useState(3600);
  const chosen = filter || filters[0] || '';

  const create = useMutation({
    mutationFn: () => {
      const body: JailCreate = {
        name: name.trim(),
        ...(source === 'existing' ? { filter: chosen } : { failregex }),
        logpath: logpath.trim(),
        ...(port.trim() && { port: port.trim() }),
        maxretry: Number(maxretry),
        findtime,
        bantime,
      };
      return api.post(`/hosts/${hostId}/jails`, body);
    },
    onSuccess: () => {
      notify('success', t('newJail.created', { name: name.trim() }));
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId] });
      onDone();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit}>
      <p className="mb-4 text-sm text-muted">{t('newJail.intro')}</p>
      <ErrorText>
        {(create.error && errorText(t, create.error)) || (listing.error && errorText(t, listing.error))}
      </ErrorText>
      <TextField
        label={t('newJail.name')}
        hint={t('newJail.nameHint')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        pattern="[A-Za-z0-9][\w.\-]{0,40}"
        required
        autoFocus
      />
      <div className="mb-4">
        <Segmented
          label={t('newJail.filter')}
          options={[
            { value: 'existing', label: t('newJail.existing') },
            { value: 'new', label: t('newJail.newFilter') },
          ]}
          value={source}
          onChange={setSource}
        />
      </div>
      {source === 'existing' ? (
        <SelectField label={t('newJail.filterName')} value={chosen} onChange={(e) => setFilter(e.target.value)}>
          {filters.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </SelectField>
      ) : (
        <TextAreaField
          label="failregex"
          hint={t('newJail.failregexHint')}
          value={failregex}
          onChange={(e) => setFailregex(e.target.value)}
          rows={4}
          className="font-mono"
          required
        />
      )}
      <TextField
        label="logpath"
        hint={t('newJail.logpathHint')}
        value={logpath}
        onChange={(e) => setLogpath(e.target.value)}
        placeholder="/var/log/app/access.log"
        required
      />
      <TextField
        label="port"
        hint={t('newJail.portHint')}
        value={port}
        onChange={(e) => setPort(e.target.value)}
        placeholder="http,https"
      />
      <TextField
        label="maxretry"
        type="number"
        min={1}
        max={1000}
        value={maxretry}
        onChange={(e) => setMaxretry(e.target.value)}
      />
      <DurationField label="findtime" value={findtime} onChange={setFindtime} disabled={false} />
      <DurationField label="bantime" value={bantime} onChange={setBantime} permanent disabled={false} />
      <p className="mb-3 text-xs text-muted">{t('newJail.after')}</p>
      <div className="flex gap-2">
        <Button type="submit" disabled={create.isPending || (source === 'existing' && !chosen)}>
          {create.isPending ? t('newJail.creating') : t('newJail.create')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

// Admins, on an instance whose config BanviewR can write (agent: AGENT_CONFIG=true there)
export function NewJailButton({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const isAdmin = useCanChangeFail2ban('admin');
  const configWritable = useHostWritable(hostId, 'config');
  if (!isAdmin || !configWritable) return null;
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        + {t('newJail.button')}
      </Button>
      <Modal open={open} title={t('newJail.title')} onClose={() => setOpen(false)}>
        <NewJailForm hostId={hostId} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}
