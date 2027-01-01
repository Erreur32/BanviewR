import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ManualAddResult } from '../../shared/blocklists.ts';
import {
  canCopySet,
  type FirewallSet,
  type FirewallSetsResult,
  SET_ENTRIES_PAGE,
  type SetEntriesResult,
} from '../../shared/firewallSets.ts';
import { api } from '../api.ts';
import { HostTag, useHostLook } from '../components/HostTag.tsx';
import { MachinesNotice, MachinesStatus } from '../components/Machines.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  ConfirmButton,
  EmptyState,
  Modal,
  Notice,
  PanelEmpty,
  Table,
  TextField,
} from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { useSettled } from '../settled.ts';
import { notify } from '../stores/notificationStore.ts';

// Read-only views of the address sets on an instance's machine: the sets, and the entries of one

export const firewallSetsQuery = (hostId: number) => ({
  queryKey: ['hosts', hostId, 'firewall', 'sets'],
  queryFn: () => api.get<FirewallSetsResult>(`/hosts/${hostId}/firewall/sets`),
  // Reads the whole firewall: not on every visit
  staleTime: 60_000,
});

// The entries of one set, or of a list's IPv4 and IPv6 sets, searched and paged by the server
export function SetEntries({ hostId, ids }: Readonly<{ hostId: number; ids: string[] }>) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const q = useSettled(search.trim());
  // The page belongs to its search: a new search starts again from the first page
  const [page, setPage] = useState({ q: '', offset: 0 });
  const offset = page.q === q ? page.offset : 0;
  const setOffset = (value: number) => setPage({ q, offset: value });
  const params = new URLSearchParams([...ids.map((id) => ['ids', id]), ['q', q], ['offset', String(offset)]]);
  const entries = useQuery({
    queryKey: ['hosts', hostId, 'firewall', 'entries', ids, q, offset],
    queryFn: () => api.get<SetEntriesResult>(`/hosts/${hostId}/firewall/sets/entries?${params}`),
    placeholderData: (previous) => previous,
  });
  const data = entries.data;
  const n = (value: number) => value.toLocaleString(i18n.language);
  const last = data ? Math.min(offset + SET_ENTRIES_PAGE, data.matched) : 0;

  return (
    <div className="space-y-3 text-sm">
      <TextField
        label={t('firewallSets.search')}
        hint={t('firewallSets.searchHint')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        autoFocus
      />
      <QueryStatus query={entries} />
      {data && !data.readable && <Notice tone="danger">{t('firewallSets.unreadable')}</Notice>}
      {data?.readable && data.missing.length === ids.length && (
        <p className="text-muted">{t('firewallSets.missing')}</p>
      )}
      {data && data.total > 0 && (
        <>
          <p className="text-xs text-muted">
            {q
              ? t('firewallSets.matched', { matched: n(data.matched), total: n(data.total) })
              : t('firewallSets.total', { total: n(data.total) })}
          </p>
          {data.entries.length === 0 ? (
            <EmptyState>{t('firewallSets.noMatch')}</EmptyState>
          ) : (
            <ul className="grid max-h-[50vh] grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-0.5 overflow-y-auto rounded-md border border-border bg-bg0 p-3 font-mono text-xs">
              {data.entries.map((entry) => (
                <li key={entry} className="truncate" title={entry}>
                  {entry}
                </li>
              ))}
            </ul>
          )}
          {data.matched > SET_ENTRIES_PAGE && (
            <div className="flex items-center justify-between gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={offset === 0 || entries.isFetching}
                onClick={() => setOffset(Math.max(0, offset - SET_ENTRIES_PAGE))}
              >
                {t('firewallSets.previous')}
              </Button>
              <span className="text-xs text-muted">
                {t('firewallSets.range', { first: n(offset + 1), last: n(last), matched: n(data.matched) })}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={last >= data.matched || entries.isFetching}
                onClick={() => setOffset(offset + SET_ENTRIES_PAGE)}
              >
                {t('firewallSets.next')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const FAMILY_LABELS = { ipv4: 'IPv4', ipv6: 'IPv6' } as const;

// The chains matching an ipset, or whether a rule uses an nftables set
function RulesCell({ set }: Readonly<{ set: FirewallSet }>) {
  const { t } = useTranslation();
  if (set.allows) return <span className="text-ok">{t('firewallSets.allows', { chains: set.chains.join(', ') })}</span>;
  if (set.chains.length > 0) return <span className="font-mono">{set.chains.join(', ')}</span>;
  if (set.hooked) return <span className="text-muted">{t('firewallSets.used')}</span>;
  return <span className="text-warn">{t('firewallSets.unused')}</span>;
}

const OWNER_TONES = { banviewr: 'accent', fail2ban: 'ok', docker: 'neutral', other: 'neutral' } as const;

function OwnerBadge({ owner, listName }: Readonly<{ owner: FirewallSet['owner']; listName: string | null }>) {
  const { t } = useTranslation();
  const label =
    owner.kind === 'banviewr' && owner.blocklistId === null ? t('firewallSets.leftover') : (listName ?? owner.label);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={OWNER_TONES[owner.kind]}>{t(`firewallSets.owners.${owner.kind}`)}</Badge>
      {label && <span className="text-xs text-muted">{label}</span>}
    </span>
  );
}

// Another tool's set into the instance's own list: a copy, the set stays as it is
function CopyButton({ hostId, set }: Readonly<{ hostId: number; set: FirewallSet }>) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const n = (value: number) => value.toLocaleString(i18n.language);
  const copy = useMutation({
    mutationFn: () => api.post<ManualAddResult>(`/hosts/${hostId}/firewall/sets/copy`, { id: set.id }),
    onSuccess: (done) => {
      notify(
        done.refusedTotal ? 'warning' : 'success',
        t('firewallSets.copied', {
          name: set.name,
          added: n(done.added),
          already: n(done.already),
          refused: n(done.refusedTotal),
        }),
      );
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId] });
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  return (
    <ConfirmButton
      size="sm"
      disabled={copy.isPending}
      confirmLabel={t('firewallSets.copyConfirm', { count: set.entries, formatted: n(set.entries) })}
      onConfirm={() => copy.mutate()}
      title={t('firewallSets.copyHint')}
    >
      {copy.isPending ? t('common.loading') : t('firewallSets.copy')}
    </ConfirmButton>
  );
}

type HostSet = { hostId: number; set: FirewallSet };

function SetRow({
  hostId,
  set,
  several,
  listName,
  canCopy,
  onOpen,
}: Readonly<
  HostSet & { several: boolean; listName: string | null; canCopy: boolean; onOpen: (row: HostSet) => void }
>) {
  const { t, i18n } = useTranslation();
  return (
    <tr>
      <td>
        <span className="font-mono text-sm">{set.name}</span>
        <p className="text-xs text-muted">
          {set.source === 'nft' ? `nftables ${set.table}` : 'ipset'}
          {set.type && ` · ${set.type}`}
        </p>
      </td>
      {several && (
        <td>
          <HostTag hostId={hostId} />
        </td>
      )}
      <td>
        <OwnerBadge owner={set.owner} listName={listName} />
      </td>
      <td className="text-xs">{set.family && FAMILY_LABELS[set.family]}</td>
      <td className="text-right tabular-nums">{set.entries.toLocaleString(i18n.language)}</td>
      <td className="text-xs">
        <RulesCell set={set} />
      </td>
      <td className="whitespace-nowrap text-right">
        {canCopy && canCopySet(set) && (
          <>
            <CopyButton hostId={hostId} set={set} />{' '}
          </>
        )}
        <Button size="sm" variant="secondary" disabled={set.entries === 0} onClick={() => onOpen({ hostId, set })}>
          {t('firewallSets.addresses')}
        </Button>
      </td>
    </tr>
  );
}

// Every set of the machines shown, whoever made it, with what blocks through it
export function FirewallSets({
  hostIds,
  filter,
  listName,
  canCopy,
}: Readonly<{
  hostIds: number[];
  filter: string;
  listName: (hostId: number, blocklistId: number | null) => string | null;
  canCopy: (hostId: number) => boolean;
}>) {
  const { t } = useTranslation();
  const several = hostIds.length > 1;
  const nameOf = useHostLook();
  const queries = useQueries({ queries: hostIds.map(firewallSetsQuery) });
  const [open, setOpen] = useState<HostSet | null>(null);
  const answers = hostIds.flatMap((hostId, i) => {
    const data = queries[i]?.data;
    return data ? [{ hostId, data }] : [];
  });
  const all = answers.flatMap(({ hostId, data }) => data.sets.map((set) => ({ hostId, set })));
  const needle = filter.trim().toLowerCase();
  const shown = all.filter(({ hostId, set }) => {
    if (!needle) return true;
    const machine = several ? nameOf(hostId).name : '';
    return `${set.name} ${set.table ?? ''} ${set.owner.label ?? ''} ${machine}`.toLowerCase().includes(needle);
  });
  // Neither ipset nor nftables: nothing could be listed there
  const isBlind = ({ data }: (typeof answers)[number]) => !data.readable.ipset && !data.readable.nftables;
  const blind = answers.filter(isBlind);
  const nothing = () => {
    if (blind.length === answers.length) return 'firewallSets.unreadable';
    return all.length === 0 ? 'firewallSets.none' : 'firewallSets.noMatch';
  };
  const columns = [
    t('firewallSets.set'),
    ...(several ? [t('nav.instance')] : []),
    t('firewallSets.owner'),
    t('firewallSets.family'),
    <span key="n" className="block text-right">
      {t('firewallSets.entries')}
    </span>,
    t('firewallSets.rules'),
    '',
  ];

  return (
    <>
      <div className="space-y-3 border-border border-b px-4 py-3 empty:hidden">
        <MachinesStatus hostIds={hostIds} queries={queries} />
        <MachinesNotice
          hostIds={answers.filter(({ data }) => !data.readable.ipset).map((a) => a.hostId)}
          several={several}
        >
          {t('firewallSets.noIpset')}
        </MachinesNotice>
        {(['nftables', 'iptables'] as const).map((tool) => (
          <MachinesNotice
            key={tool}
            hostIds={answers.filter((a) => !isBlind(a) && !a.data.readable[tool]).map((a) => a.hostId)}
            several={several}
          >
            {t('firewallSets.toolsUnreadable', { tools: tool })}
          </MachinesNotice>
        ))}
      </div>
      {answers.length > 0 && shown.length === 0 && <PanelEmpty>{t(nothing())}</PanelEmpty>}
      {shown.length > 0 && (
        <Table columns={columns} flush>
          {shown.map(({ hostId, set }) => (
            <SetRow
              key={`${hostId}-${set.id}`}
              hostId={hostId}
              set={set}
              several={several}
              listName={listName(hostId, set.owner.blocklistId)}
              canCopy={canCopy(hostId)}
              onOpen={setOpen}
            />
          ))}
        </Table>
      )}
      <Modal open={open !== null} title={open?.set.name ?? ''} size="lg" onClose={() => setOpen(null)}>
        {open && <SetEntries hostId={open.hostId} ids={[open.set.id]} />}
      </Modal>
    </>
  );
}
