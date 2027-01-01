import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BLOCKLIST_PRESETS,
  type BlocklistDirection,
  type BlocklistRow,
  blocklistDirection,
} from '../../shared/blocklists.ts';
import type { HostRow } from '../../shared/hosts.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { BarInput, Switch } from '../components/fields.tsx';
import { HostPage, MachineTabs } from '../components/HostSwitch.tsx';
import { HostTag } from '../components/HostTag.tsx';
import { MachinesNotice, MachinesStatus, together } from '../components/Machines.tsx';
import {
  Badge,
  Button,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  HelpTitle,
  Modal,
  Notice,
  PanelEmpty,
  SelectField,
  Table,
  TabPanel,
  TextField,
} from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { ALL_HOSTS, hostsQuery, hostWritable } from '../hosts.ts';
import { BLOCK_TABS } from '../linkSearch.ts';
import { notify } from '../stores/notificationStore.ts';
import { useTab } from '../tabs.ts';
import { FirewallSets, firewallSetsQuery, SetEntries } from './FirewallSets.tsx';
import { ManualBlocklist } from './ManualBlocklist.tsx';

const listsKey = (hostId: number) => ['hosts', hostId, 'blocklists'];
const listsQuery = (hostId: number) => ({
  queryKey: listsKey(hostId),
  queryFn: () => api.get<{ blocklists: BlocklistRow[] }>(`/hosts/${hostId}/blocklists`),
});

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

// Added off unless asked, then loaded at once. Several machines: the form asks which one
function AddForm({ hosts, onDone }: Readonly<{ hosts: HostRow[]; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [hostId, setHostId] = useState(hosts.length === 1 ? hosts[0]?.id : undefined);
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
    onSettled: () => hostId !== undefined && queryClient.invalidateQueries({ queryKey: listsKey(hostId) }),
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
      {hosts.length > 1 && (
        <SelectField
          label={t('nav.instance')}
          value={hostId ?? ''}
          onChange={(e) => setHostId(e.target.value ? Number(e.target.value) : undefined)}
          required
        >
          <option value="">{t('blocklists.chooseInstance')}</option>
          {hosts.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </SelectField>
      )}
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
      {list.lastError && <Notice tone="danger">{list.lastError}</Notice>}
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
  several,
  canWrite,
  onDetails,
  onAddresses,
}: Readonly<{
  hostId: number;
  several: boolean;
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
      {several && (
        <td>
          <HostTag hostId={hostId} />
        </td>
      )}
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
          <span className="inline-flex items-center gap-2 text-xs">
            <Switch
              aria-label={name}
              checked={list.enabled}
              disabled={busy}
              onChange={(e) => toggle.mutate(e.target.checked)}
            />
            <span className={list.enabled ? 'text-ok' : 'text-muted'}>
              {toggle.isPending ? t('blocklists.loading') : t(list.enabled ? 'blocklists.on' : 'blocklists.off')}
            </span>
          </span>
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

type HostList = { hostId: number; list: BlocklistRow };

// The manual list belongs to one machine: several shown, a tab for each
function ManualLists({ hosts }: Readonly<{ hosts: HostRow[] }>) {
  const [chosen, setChosen] = useState(hosts[0]?.id);
  return (
    <div className="space-y-4">
      {hosts.length > 1 && <MachineTabs list={hosts} value={chosen} onChange={setChosen} />}
      {chosen !== undefined && <ManualBlocklist key={chosen} hostId={chosen} />}
    </div>
  );
}

// The lists and sets of one machine, or of all of them in one table: each row acts on its own machine
function Blocklists({ hosts }: Readonly<{ hosts: HostRow[] }>) {
  const { t } = useTranslation();
  const several = hosts.length > 1;
  const hostIds = hosts.map((h) => h.id);
  const roleCanWrite = useCanChangeFail2ban('admin');
  const writable = roleCanWrite ? hosts.filter((h) => hostWritable(h, 'blocklists')) : [];
  const canWrite = (hostId: number) => writable.some((h) => h.id === hostId);
  const lists = useQueries({ queries: hostIds.map(listsQuery) });
  // Without ipset on the machine no list can load: said before anyone tries
  const sets = useQueries({ queries: hostIds.map(firewallSetsQuery) });
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [detailsOf, setDetailsOf] = useState<{ hostId: number; id: number } | null>(null);
  const [addressesOf, setAddressesOf] = useState<HostList | null>(null);
  const [view, setView] = useTab('/blocklists', BLOCK_TABS, 'sets');
  const rows: HostList[] = hostIds.flatMap((hostId, i) =>
    (lists[i]?.data?.blocklists ?? []).map((list) => ({ hostId, list })),
  );
  const find = (hostId: number, id: number | null) => rows.find((r) => r.hostId === hostId && r.list.id === id)?.list;
  const nameOf = (list: BlocklistRow) => (list.kind === 'manual' ? t('manual.title') : list.name);
  const listName = (hostId: number, id: number | null) => {
    const list = find(hostId, id);
    return list ? nameOf(list) : null;
  };
  const details = detailsOf ? find(detailsOf.hostId, detailsOf.id) : undefined;
  const listsRead = lists.some((q) => q.data);
  const setCount = sets.reduce((total, q) => total + (q.data?.sets.length ?? 0), 0);
  const columns = [
    t('blocklists.list'),
    ...(several ? [t('nav.instance')] : []),
    <span key="n" className="block text-right">
      {t('blocklists.entries')}
    </span>,
    t('blocklists.direction'),
    t('blocklists.loadedAt'),
    t('blocklists.state'),
    '',
  ];

  return (
    <div className="space-y-4">
      {view === 'lists' && (
        <>
          <MachinesStatus hostIds={hostIds} queries={lists} />
          <MachinesNotice hostIds={hostIds.filter((_, i) => sets[i]?.data?.readable.ipset === false)} several={several}>
            {t('firewallSets.noIpset')}
          </MachinesNotice>
        </>
      )}
      <MachinesNotice
        hostIds={hosts.filter((h) => h.mode === 'agent' && !hostWritable(h, 'blocklists')).map((h) => h.id)}
        several={several}
        tone="accent"
      >
        {t('blocklists.agentOff')}
      </MachinesNotice>
      <TabPanel
        label={t('firewallSets.view')}
        value={view}
        onChange={setView}
        tools={
          view === 'sets' ? (
            <BarInput label={t('firewallSets.filter')} value={filter} onChange={setFilter} />
          ) : (
            <>
              <Button variant="secondary" size="icon" onClick={() => setManualOpen(true)}>
                {t('manual.title')}
              </Button>
              {writable.length > 0 && (
                <Button size="icon" onClick={() => setAdding(true)}>
                  {t('blocklists.addButton')}
                </Button>
              )}
            </>
          )
        }
        refresh={together(view === 'sets' ? sets : lists)}
        tabs={[
          {
            id: 'sets',
            label: t('firewallSets.tabSets'),
            badge: sets.some((q) => q.data) ? setCount : undefined,
            help: t('firewallSets.intro'),
          },
          {
            id: 'lists',
            label: t('firewallSets.tabLists'),
            badge: listsRead ? rows.length : undefined,
            help: t('blocklists.autoRefresh'),
          },
        ]}
      >
        {view === 'sets' ? (
          <FirewallSets filter={filter} hostIds={hostIds} listName={listName} canCopy={canWrite} />
        ) : (
          <>
            {listsRead && rows.length === 0 && <PanelEmpty>{t('blocklists.none')}</PanelEmpty>}
            {rows.length > 0 && (
              <Table columns={columns} flush>
                {rows.map((row) => (
                  <ListRow
                    key={`${row.hostId}-${row.list.id}`}
                    hostId={row.hostId}
                    list={row.list}
                    several={several}
                    canWrite={canWrite(row.hostId)}
                    onDetails={() => setDetailsOf({ hostId: row.hostId, id: row.list.id })}
                    onAddresses={() => setAddressesOf(row)}
                  />
                ))}
              </Table>
            )}
          </>
        )}
      </TabPanel>
      <Modal open={adding} title={t('blocklists.addTitle')} size="lg" onClose={() => setAdding(false)}>
        <AddForm hosts={writable} onDone={() => setAdding(false)} />
      </Modal>
      <Modal
        open={manualOpen}
        title={<HelpTitle help={t('manual.intro')}>{t('manual.title')}</HelpTitle>}
        size="xl"
        onClose={() => setManualOpen(false)}
      >
        <ManualLists hosts={hosts} />
      </Modal>
      <Modal
        open={addressesOf !== null}
        title={addressesOf ? t('firewallSets.addressesOf', { name: nameOf(addressesOf.list) }) : ''}
        size="lg"
        onClose={() => setAddressesOf(null)}
      >
        {addressesOf && (
          <SetEntries
            hostId={addressesOf.hostId}
            ids={[`ipset:${addressesOf.list.set}`, `ipset:${addressesOf.list.set}-6`]}
          />
        )}
      </Modal>
      <Modal open={details !== undefined} title={details ? nameOf(details) : ''} onClose={() => setDetailsOf(null)}>
        {detailsOf && details && (
          <div className="space-y-4">
            {several && <HostTag hostId={detailsOf.hostId} />}
            <ListDetails
              hostId={detailsOf.hostId}
              list={details}
              name={nameOf(details)}
              canWrite={canWrite(detailsOf.hostId)}
              onDone={() => setDetailsOf(null)}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

export function BlocklistsPage() {
  const { t } = useTranslation();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  return (
    <HostPage icon="blocklists" title={t('blocklists.title')} intro={t('blocklists.intro')} global>
      {(hostId) => (
        <Blocklists key={hostId} hosts={hostId === ALL_HOSTS ? hosts : hosts.filter((h) => h.id === hostId)} />
      )}
    </HostPage>
  );
}
