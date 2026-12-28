import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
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
import { QueryStatus } from '../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Modal,
  Notice,
  Segmented,
  SelectField,
  Table,
  TextField,
} from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery, useHostWritable } from '../hosts.ts';
import type { BLOCK_TABS } from '../linkSearch.ts';
import { notify } from '../stores/notificationStore.ts';
import { FirewallSets, firewallSetsQuery, SetEntries } from './FirewallSets.tsx';
import { ManualBlocklist } from './ManualBlocklist.tsx';

const listsKey = (hostId: number) => ['hosts', hostId, 'blocklists'];

// Down into the machine, up out of it: the arrow reads before the word
const DIRECTION_ARROWS: Record<BlocklistDirection, string> = { in: '↓', out: '↑', both: '⇅' };
const directionLabel = (t: (key: string) => string, d: BlocklistDirection) =>
  `${DIRECTION_ARROWS[d]} ${t(`blocklists.directions.${d}`)}`;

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
          {directionLabel(t, d)}
        </option>
      ))}
    </SelectField>
  );
}

// Added off unless asked, then loaded at once
function AddForm({ hostId, onDone }: Readonly<{ hostId: number; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [direction, setDirection] = useState<BlocklistDirection>('in');
  const [enable, setEnable] = useState(true);
  const create = useMutation({
    mutationFn: async () => {
      const made = await api.post<{ blocklist: BlocklistRow }>(`/hosts/${hostId}/blocklists`, { name, url, direction });
      if (enable) await api.patch(`/hosts/${hostId}/blocklists/${made.blocklist.id}`, { enabled: true });
    },
    onSuccess: () => {
      notify('success', t('blocklists.added', { name }));
      onDone();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: listsKey(hostId) }),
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
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label={t('blocklists.name')} value={name} onChange={(e) => setName(e.target.value)} required />
        <DirectionSelect label={t('blocklists.direction')} value={direction} onChange={setDirection} />
      </div>
      <TextField
        label={t('blocklists.url')}
        hint={t('blocklists.urlHint')}
        type="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        required
      />
      <div className="mb-4">
        <Notice tone="accent" dismiss="blocklists.privacy">
          <span className="text-xs text-muted">{t('blocklists.privacy')}</span>
        </Notice>
      </div>
      <CheckboxField label={t('blocklists.enableNow')} checked={enable} onChange={(e) => setEnable(e.target.checked)} />
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? t('blocklists.loading') : t(enable ? 'blocklists.addOn' : 'blocklists.add')}
        </Button>
      </div>
    </form>
  );
}

const sourceOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function useListActions(hostId: number, list: BlocklistRow, name: string) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const base = `/hosts/${hostId}/blocklists/${list.id}`;
  const options = {
    onSettled: () => queryClient.invalidateQueries({ queryKey: listsKey(hostId) }),
    onError: (err: Error) => notify('error', errorText(t, err)),
  };
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.patch(base, { enabled }),
    onSuccess: (_done: unknown, enabled: boolean) =>
      notify('success', t(enabled ? 'blocklists.turnedOn' : 'blocklists.turnedOff', { name })),
    ...options,
  });
  const turn = useMutation({
    mutationFn: (direction: BlocklistDirection) => api.patch(base, { direction }),
    onSuccess: (_done: unknown, direction: BlocklistDirection) =>
      notify('success', t('blocklists.directionChanged', { name, direction: directionLabel(t, direction) })),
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
  return { toggle, turn, reload, remove, busy };
}

// Everything about one list that the table leaves out: source, sets, errors, direction, delete
function ListDetails({
  hostId,
  list,
  name,
  canWrite,
  onDone,
}: Readonly<{ hostId: number; list: BlocklistRow; name: string; canWrite: boolean; onDone: () => void }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const { turn, remove, busy } = useListActions(hostId, list, name);
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-3 gap-y-2">
        <dt className="text-muted">{t('blocklists.source')}</dt>
        <dd className="break-all font-mono text-xs">{list.kind === 'manual' ? t('manual.byHand') : list.url}</dd>
        <dt className="text-muted">{t('blocklists.sets')}</dt>
        <dd className="font-mono text-xs">
          {list.set}
          {list.entries6 > 0 && `, ${list.set}-6`}
        </dd>
        <dt className="text-muted">{t('blocklists.loadedAt')}</dt>
        <dd>{list.loadedAt ? formatDate(list.loadedAt) : t('blocklists.never')}</dd>
        {list.copyAt && (
          <>
            <dt className="text-muted">{t('blocklists.copy')}</dt>
            <dd>{formatDate(list.copyAt)}</dd>
          </>
        )}
        {list.skipped > 0 && (
          <>
            <dt className="text-muted">{t('blocklists.left')}</dt>
            <dd>{t('blocklists.skipped', { count: list.skipped })}</dd>
          </>
        )}
      </dl>
      {list.lastError && (
        <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-danger">{list.lastError}</p>
      )}
      {canWrite ? (
        <DirectionSelect
          label={t('blocklists.direction')}
          value={list.direction}
          disabled={busy}
          onChange={(d) => turn.mutate(d)}
        />
      ) : (
        <p>
          <span className="text-muted">{t('blocklists.direction')} : </span>
          {directionLabel(t, list.direction)}
        </p>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        {canWrite ? (
          <ConfirmButton
            disabled={busy}
            confirmLabel={t('blocklists.confirmDelete')}
            onConfirm={() => remove.mutate(undefined, { onSuccess: onDone })}
          >
            {t('blocklists.delete')}
          </ConfirmButton>
        ) : (
          <span />
        )}
        <Button variant="secondary" onClick={onDone}>
          {t('common.close')}
        </Button>
      </div>
    </div>
  );
}

function ListRow({
  hostId,
  list,
  canWrite,
  onDetails,
  onAddresses,
}: Readonly<{
  hostId: number;
  list: BlocklistRow;
  canWrite: boolean;
  onDetails: () => void;
  onAddresses: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const formatDate = useFormatDateTime();
  const name = list.kind === 'manual' ? t('manual.title') : list.name;
  const { toggle, reload, busy } = useListActions(hostId, list, name);

  return (
    <tr>
      <td>
        <span className="font-medium">{name}</span>
        <p className="max-w-xs truncate text-xs text-muted" title={list.url}>
          {list.kind === 'manual' ? t('manual.byHand') : sourceOf(list.url)}
        </p>
        {list.lastError && (
          <p className="max-w-xs truncate text-xs text-warn" title={list.lastError}>
            {list.lastError}
          </p>
        )}
      </td>
      <td className="whitespace-nowrap text-right tabular-nums">
        {list.entries.toLocaleString(i18n.language)}
        {list.entries6 > 0 && (
          <p className="text-xs text-muted">
            {t('blocklists.ofIpv6', { formatted: list.entries6.toLocaleString(i18n.language) })}
          </p>
        )}
      </td>
      <td>
        <Badge tone={list.direction === 'in' ? 'accent' : 'danger'}>{directionLabel(t, list.direction)}</Badge>
      </td>
      <td className="whitespace-nowrap text-xs text-muted">
        {list.loadedAt ? formatDate(list.loadedAt) : t('blocklists.never')}
      </td>
      <td>
        {canWrite ? (
          <label className="inline-flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={list.enabled}
              disabled={busy}
              onChange={(e) => toggle.mutate(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-ok)]"
            />
            <span className={list.enabled ? 'text-ok' : 'text-muted'}>
              {toggle.isPending ? t('blocklists.loading') : t(list.enabled ? 'blocklists.on' : 'blocklists.off')}
            </span>
          </label>
        ) : (
          <Badge tone={list.enabled ? 'ok' : 'neutral'}>{t(list.enabled ? 'blocklists.on' : 'blocklists.off')}</Badge>
        )}
      </td>
      <td className="whitespace-nowrap text-right">
        {canWrite && list.enabled && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => reload.mutate()}
            title={t('blocklists.refresh')}
          >
            {reload.isPending ? t('blocklists.loading') : t('blocklists.refresh')}
          </Button>
        )}{' '}
        {list.enabled && list.entries > 0 && (
          <>
            <Button size="sm" variant="secondary" onClick={onAddresses}>
              {t('firewallSets.addresses')}
            </Button>{' '}
          </>
        )}
        <Button size="sm" variant="secondary" onClick={onDetails}>
          {t('blocklists.details')}
        </Button>
      </td>
    </tr>
  );
}

function HostBlocklists({ hostId }: Readonly<{ hostId: number }>) {
  const { t, i18n } = useTranslation();
  const roleCanWrite = useCanChangeFail2ban('admin');
  const hostWritable = useHostWritable(hostId, 'blocklists');
  const canWrite = roleCanWrite && hostWritable;
  const isAgent = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId)?.mode === 'agent';
  const lists = useQuery({
    queryKey: listsKey(hostId),
    queryFn: () => api.get<{ blocklists: BlocklistRow[] }>(`/hosts/${hostId}/blocklists`),
  });
  const [adding, setAdding] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [detailsId, setDetailsId] = useState<number | null>(null);
  const [addressesOf, setAddressesOf] = useState<BlocklistRow | null>(null);
  const [view, setView] = useState<(typeof BLOCK_TABS)[number]>(useSearch({ from: '/app/blocklists' }).tab ?? 'sets');
  // Without ipset on the machine no list can load: said before anyone tries
  const sets = useQuery(firewallSetsQuery(hostId));
  const noIpset = sets.data?.readable.ipset === false;
  const rows = lists.data?.blocklists ?? [];
  const details = rows.find((l) => l.id === detailsId);
  const manual = rows.find((l) => l.kind === 'manual');
  const listName = (id: number | null) => {
    const list = rows.find((l) => l.id === id);
    if (!list) return null;
    return list.kind === 'manual' ? t('manual.title') : list.name;
  };
  const active = rows.filter((l) => l.enabled);
  const blocked = active.reduce((n, l) => n + l.entries, 0);
  const columns = [
    t('blocklists.list'),
    <span key="n" className="block text-right">
      {t('blocklists.entries')}
    </span>,
    t('blocklists.direction'),
    t('blocklists.loadedAt'),
    t('blocklists.state'),
    '',
  ];

  const tabs = (
    <Segmented
      label={t('firewallSets.view')}
      value={view}
      onChange={setView}
      options={[
        { value: 'sets', label: t('firewallSets.tabSets') },
        { value: 'lists', label: t('firewallSets.tabLists') },
      ]}
    />
  );
  if (view === 'sets') {
    return (
      <div className="space-y-3">
        {tabs}
        <FirewallSets hostId={hostId} listName={listName} canCopy={canWrite} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {tabs}
      <QueryStatus query={lists} />
      {noIpset && <Notice>{t('firewallSets.noIpset')}</Notice>}
      {isAgent && !hostWritable && (
        <p className="rounded-md border border-border bg-bg1 p-3 text-sm text-muted">{t('blocklists.agentOff')}</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {t('blocklists.summary', {
            active: active.length,
            total: rows.length,
            blocked: blocked.toLocaleString(i18n.language),
          })}
          <span className="block text-xs">{t('blocklists.autoRefresh')}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setManualOpen(true)}>
            {t('manual.title')}
            {manual ? ` (${manual.entries.toLocaleString(i18n.language)})` : ''}
          </Button>
          {canWrite && <Button onClick={() => setAdding(true)}>{t('blocklists.addButton')}</Button>}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-border border-dashed p-6 text-center text-sm text-muted">
          {t('blocklists.none')}
        </p>
      ) : (
        <Table columns={columns}>
          {rows.map((list) => (
            <ListRow
              key={list.id}
              hostId={hostId}
              list={list}
              canWrite={canWrite}
              onDetails={() => setDetailsId(list.id)}
              onAddresses={() => setAddressesOf(list)}
            />
          ))}
        </Table>
      )}
      <Modal open={adding} title={t('blocklists.addTitle')} size="lg" onClose={() => setAdding(false)}>
        <AddForm hostId={hostId} onDone={() => setAdding(false)} />
      </Modal>
      <Modal open={manualOpen} title={t('manual.title')} size="xl" onClose={() => setManualOpen(false)}>
        <ManualBlocklist hostId={hostId} />
      </Modal>
      <Modal
        open={addressesOf !== null}
        title={addressesOf ? t('firewallSets.addressesOf', { name: listName(addressesOf.id) }) : ''}
        size="lg"
        onClose={() => setAddressesOf(null)}
      >
        {addressesOf && <SetEntries hostId={hostId} ids={[`ipset:${addressesOf.set}`, `ipset:${addressesOf.set}-6`]} />}
      </Modal>
      <Modal
        open={details !== undefined}
        title={details ? (details.kind === 'manual' ? t('manual.title') : details.name) : ''}
        onClose={() => setDetailsId(null)}
      >
        {details && (
          <ListDetails
            hostId={hostId}
            list={details}
            name={details.kind === 'manual' ? t('manual.title') : details.name}
            canWrite={canWrite}
            onDone={() => setDetailsId(null)}
          />
        )}
      </Modal>
    </div>
  );
}

export function BlocklistsPage() {
  const { t } = useTranslation();
  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('blocklists.title')}</h1>
      <p className="max-w-4xl text-sm text-muted">{t('blocklists.intro')}</p>
      <HostSwitch>{(hostId) => <HostBlocklists key={hostId} hostId={hostId} />}</HostSwitch>
    </div>
  );
}
