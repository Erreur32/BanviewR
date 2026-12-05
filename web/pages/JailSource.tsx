import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigFile } from '../../shared/config.ts';
import type { JailConfig, JailRow, JailSourceChange } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { Button, Card, ErrorText, SelectField, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { notify } from '../stores/notificationStore.ts';
import { filterNames } from './NewJail.tsx';

// Only what changed: values such as %(sshd_log)s stay as they are unless replaced
function changeOf(config: JailConfig, filter: string, logpath: string, port: string): JailSourceChange {
  return {
    ...(filter && filter !== config.filter && { filter }),
    ...(logpath.trim() && logpath.trim() !== config.logpath && { logpath: logpath.trim() }),
    ...(port.trim() && port.trim() !== config.port && { port: port.trim() }),
  };
}

function SourceForm({ hostId, jail, config }: Readonly<{ hostId: number; jail: string; config: JailConfig }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const listing = useQuery({
    queryKey: ['hosts', hostId, 'config', 'files'],
    queryFn: () => api.get<{ files: ConfigFile[] }>(`/hosts/${hostId}/config/files`),
  });
  const filters = filterNames(listing.data?.files ?? []);
  const [filter, setFilter] = useState(config.filter ?? '');
  const [logpath, setLogpath] = useState(config.logpath ?? '');
  const [port, setPort] = useState(config.port ?? '');
  const change = changeOf(config, filter, logpath, port);
  const save = useMutation({
    mutationFn: () => api.patch(`/hosts/${hostId}/jails/${jail}/source`, change),
    onSuccess: () => {
      notify('success', t('jail.sourceSaved'));
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId] });
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }
  return (
    <form onSubmit={submit}>
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <SelectField label="filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
        {!filters.includes(filter) && <option value={filter}>{filter || '?'}</option>}
        {filters.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </SelectField>
      <TextField
        label="logpath"
        hint={t('newJail.logpathHint')}
        value={logpath}
        onChange={(e) => setLogpath(e.target.value)}
      />
      <TextField label="port" hint={t('newJail.portHint')} value={port} onChange={(e) => setPort(e.target.value)} />
      <p className="mb-3 text-xs text-muted">{t('jail.sourceHint')}</p>
      <Button type="submit" disabled={save.isPending || Object.keys(change).length === 0}>
        {t('jail.save')}
      </Button>
    </form>
  );
}

// The filter, the log file and the ports, as the config files say (agents from 0.31.0 for the last two)
export function SourceCard({ hostId, jail, canEdit }: Readonly<{ hostId: number; jail: string; canEdit: boolean }>) {
  const { t } = useTranslation();
  const jails = useQuery({
    queryKey: ['hosts', hostId, 'jails'],
    queryFn: () => api.get<{ jails: JailRow[] }>(`/hosts/${hostId}/jails`),
  });
  const config = jails.data?.jails.find((j) => j.name === jail)?.config;
  if (!config || config.logpath === undefined) return null;
  return (
    <Card title={t('jail.sourceTitle')}>
      {canEdit ? (
        <SourceForm key={JSON.stringify(config)} hostId={hostId} jail={jail} config={config} />
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {(['filter', 'logpath', 'port'] as const).map((key) => (
            <div key={key} className="contents">
              <dt className="text-muted">{key}</dt>
              <dd className="break-all font-mono text-xs">{config[key] ?? '·'}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
