import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BLOCKLIST_PRESETS,
  type BlocklistDirection,
  type BlocklistRow,
  blocklistDirection,
} from '../../shared/blocklists.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { HostSwitch } from '../components/HostSwitch.tsx';
import { Badge, Button, Card, ConfirmButton, ErrorText, SelectField, Table, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery, useHostWritable } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import { ManualBlocklistCard } from './ManualBlocklist.tsx';

const listsKey = (hostId: number) => ['hosts', hostId, 'blocklists'];

// in, out or both, with what each one blocks
function DirectionSelect({
  value,
  onChange,
  disabled,
  label,
}: {
  value: BlocklistDirection;
  onChange: (direction: BlocklistDirection) => void;
  disabled?: boolean;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <SelectField
      label={label}
      hint={t(`blocklists.directionHints.${value}`)}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(blocklistDirection.parse(e.target.value))}
    >
      {blocklistDirection.options.map((d) => (
        <option key={d} value={d}>
          {t(`blocklists.directions.${d}`)}
        </option>
      ))}
    </SelectField>
  );
}

function AddCard({ hostId }: { hostId: number }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [direction, setDirection] = useState<BlocklistDirection>('in');
  const create = useMutation({
    mutationFn: () => api.post(`/hosts/${hostId}/blocklists`, { name, url, direction }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: listsKey(hostId) });
      notify('success', t('blocklists.added', { name }));
      setName('');
      setUrl('');
      setDirection('in');
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }
  function pick(index: string) {
    const preset = BLOCKLIST_PRESETS[Number(index)];
    if (!preset) return;
    setName(preset.name);
    setUrl(preset.url);
  }

  return (
    <Card title={t('blocklists.addTitle')}>
      <form onSubmit={submit}>
        <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
        <SelectField label={t('blocklists.preset')} value="" onChange={(e) => pick(e.target.value)}>
          <option value="">{t('blocklists.custom')}</option>
          {BLOCKLIST_PRESETS.map((p, i) => (
            <option key={p.url} value={i}>
              {p.name}
            </option>
          ))}
        </SelectField>
        <TextField label={t('blocklists.name')} value={name} onChange={(e) => setName(e.target.value)} required />
        <TextField
          label={t('blocklists.url')}
          hint={t('blocklists.urlHint')}
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <DirectionSelect label={t('blocklists.direction')} value={direction} onChange={setDirection} />
        <Button type="submit" disabled={create.isPending}>
          {t('blocklists.add')}
        </Button>
      </form>
    </Card>
  );
}

function ListRow({ hostId, list, canWrite }: { hostId: number; list: BlocklistRow; canWrite: boolean }) {
  const { t, i18n } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const base = `/hosts/${hostId}/blocklists/${list.id}`;
  const options = {
    onSettled: () => queryClient.invalidateQueries({ queryKey: listsKey(hostId) }),
    onError: (err: Error) => notify('error', errorText(t, err)),
  };
  const name = list.kind === 'manual' ? t('manual.title') : list.name;
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.patch(base, { enabled }),
    onSuccess: (_done: unknown, enabled: boolean) =>
      notify('success', t(enabled ? 'blocklists.turnedOn' : 'blocklists.turnedOff', { name })),
    ...options,
  });
  const turn = useMutation({
    mutationFn: (direction: BlocklistDirection) => api.patch(base, { direction }),
    onSuccess: (_done: unknown, direction: BlocklistDirection) =>
      notify('success', t('blocklists.directionChanged', { name, direction: t(`blocklists.directions.${direction}`) })),
    ...options,
  });
  const reload = useMutation({
    mutationFn: () => api.post(`${base}/refresh`),
    onSuccess: () => notify('success', t('blocklists.reloaded', { name })),
    ...options,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(base),
    onSuccess: () => notify('success', t('blocklists.deleted', { name })),
    ...options,
  });
  const busy = toggle.isPending || turn.isPending || reload.isPending || remove.isPending;

  return (
    <tr>
      <td>
        {list.kind === 'manual' ? t('manual.title') : list.name}{' '}
        <Badge tone={list.enabled ? 'ok' : 'neutral'}>{t(list.enabled ? 'blocklists.on' : 'blocklists.off')}</Badge>
        <p className="max-w-xs truncate text-xs text-muted" title={list.url}>
          {list.kind === 'manual' ? t('manual.byHand') : list.url}
        </p>
      </td>
      <td className="whitespace-nowrap">
        {list.entries.toLocaleString(i18n.language)}
        {list.entries6 > 0 && (
          <p className="text-xs text-muted">
            {t('blocklists.ofIpv6', { formatted: list.entries6.toLocaleString(i18n.language) })}
          </p>
        )}
        {list.skipped > 0 && <p className="text-xs text-muted">{t('blocklists.skipped', { count: list.skipped })}</p>}
      </td>
      <td className="text-xs">
        {list.loadedAt ? formatDate(list.loadedAt) : <span className="text-muted">{t('blocklists.never')}</span>}
        {list.lastError && <p className="text-danger">{list.lastError}</p>}
        {list.copyAt && <p className="text-muted">{t('blocklists.copyAt', { date: formatDate(list.copyAt) })}</p>}
        <p className="font-mono text-muted">
          {list.set}
          {list.entries6 > 0 && `, ${list.set}-6`}
        </p>
      </td>
      <td className="text-xs">
        {canWrite ? (
          <DirectionSelect
            label={t('blocklists.direction')}
            value={list.direction}
            disabled={busy}
            onChange={(d) => turn.mutate(d)}
          />
        ) : (
          t(`blocklists.directions.${list.direction}`)
        )}
      </td>
      {canWrite && (
        <td>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => toggle.mutate(!list.enabled)}>
              {toggle.isPending
                ? t('blocklists.loading')
                : t(list.enabled ? 'blocklists.turnOff' : 'blocklists.turnOn')}
            </Button>
            {list.enabled && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => reload.mutate()}>
                {reload.isPending ? t('blocklists.loading') : t('blocklists.refresh')}
              </Button>
            )}
            <ConfirmButton
              size="sm"
              disabled={busy}
              confirmLabel={t('blocklists.confirmDelete')}
              onConfirm={() => remove.mutate()}
            >
              {t('blocklists.delete')}
            </ConfirmButton>
          </div>
        </td>
      )}
    </tr>
  );
}

function HostBlocklists({ hostId }: { hostId: number }) {
  const { t } = useTranslation();
  const roleCanWrite = useCanChangeFail2ban('admin');
  const hostWritable = useHostWritable(hostId, 'blocklists');
  const canWrite = roleCanWrite && hostWritable;
  const isAgent = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId)?.mode === 'agent';
  const lists = useQuery({
    queryKey: listsKey(hostId),
    queryFn: () => api.get<{ blocklists: BlocklistRow[] }>(`/hosts/${hostId}/blocklists`),
  });
  const rows = lists.data?.blocklists ?? [];
  const columns = [t('blocklists.list'), t('blocklists.entries'), t('blocklists.loadedAt'), t('blocklists.direction')];

  return (
    <>
      <ErrorText>{lists.error && errorText(t, lists.error)}</ErrorText>
      {isAgent && !hostWritable && (
        <p className="rounded-md border border-border bg-bg1 p-3 text-sm text-muted">{t('blocklists.agentOff')}</p>
      )}
      <Card title={t('blocklists.listsTitle')}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">{t('blocklists.none')}</p>
        ) : (
          <Table columns={canWrite ? [...columns, ''] : columns}>
            {rows.map((list) => (
              <ListRow key={list.id} hostId={hostId} list={list} canWrite={canWrite} />
            ))}
          </Table>
        )}
      </Card>
      <ManualBlocklistCard hostId={hostId} />
      {canWrite && <AddCard hostId={hostId} />}
    </>
  );
}

export function BlocklistsPage() {
  const { t } = useTranslation();
  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('blocklists.title')}</h1>
      <p className="text-sm text-muted">{t('blocklists.intro')}</p>
      <p className="text-sm text-muted">{t('blocklists.privacy')}</p>
      <HostSwitch>{(hostId) => <HostBlocklists key={hostId} hostId={hostId} />}</HostSwitch>
    </div>
  );
}
