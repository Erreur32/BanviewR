import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type FirewallSet,
  type FirewallSetsResult,
  SET_ENTRIES_PAGE,
  type SetEntriesResult,
} from '../../shared/firewallSets.ts';
import { api } from '../api.ts';
import { Badge, Button, ErrorText, Modal, Table, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';

// Read-only views of the address sets on an instance's machine: the sets, and the entries of one

export const firewallSetsQuery = (hostId: number) => ({
  queryKey: ['hosts', hostId, 'firewall', 'sets'],
  queryFn: () => api.get<FirewallSetsResult>(`/hosts/${hostId}/firewall/sets`),
  // Reads the whole firewall: not on every visit
  staleTime: 60_000,
});

// Waits for typing to pause before asking the server
function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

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
      <ErrorText>{entries.error && errorText(t, entries.error)}</ErrorText>
      {data && !data.readable && <p className="text-warn">{t('firewallSets.unreadable')}</p>}
      {data && data.missing.length === ids.length && data.readable && (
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
            <p className="rounded-md border border-border border-dashed p-4 text-center text-muted">
              {t('firewallSets.noMatch')}
            </p>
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

// Every set of the machine, whoever made it, with what blocks through it
export function FirewallSets({
  hostId,
  listName,
}: Readonly<{ hostId: number; listName: (blocklistId: number | null) => string | null }>) {
  const { t, i18n } = useTranslation();
  const sets = useQuery(firewallSetsQuery(hostId));
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<FirewallSet | null>(null);
  const data = sets.data;
  const needle = filter.trim().toLowerCase();
  const shown = (data?.sets ?? []).filter(
    (s) => !needle || `${s.name} ${s.table ?? ''} ${s.owner.label ?? ''}`.toLowerCase().includes(needle),
  );
  const unreadable = data ? (['ipset', 'nftables', 'iptables'] as const).filter((tool) => !data.readable[tool]) : [];
  const columns = [
    t('firewallSets.set'),
    t('firewallSets.owner'),
    t('firewallSets.family'),
    <span key="n" className="block text-right">
      {t('firewallSets.entries')}
    </span>,
    t('firewallSets.rules'),
    '',
  ];

  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-sm text-muted">{t('firewallSets.intro')}</p>
      <ErrorText>{sets.error && errorText(t, sets.error)}</ErrorText>
      {unreadable.length > 0 && (
        <p className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
          {t('firewallSets.toolsUnreadable', { tools: unreadable.join(', ') })}
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full max-w-xs">
          <TextField label={t('firewallSets.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <Button variant="secondary" disabled={sets.isFetching} onClick={() => void sets.refetch()}>
          {sets.isFetching ? t('common.loading') : t('common.refresh')}
        </Button>
      </div>
      {data && shown.length === 0 ? (
        <p className="rounded-lg border border-border border-dashed p-6 text-center text-sm text-muted">
          {t('firewallSets.none')}
        </p>
      ) : (
        <Table columns={columns}>
          {shown.map((s) => (
            <tr key={s.id}>
              <td>
                <span className="font-mono text-sm">{s.name}</span>
                <p className="text-xs text-muted">
                  {s.source === 'nft' ? `nftables ${s.table}` : 'ipset'}
                  {s.type && ` · ${s.type}`}
                </p>
              </td>
              <td>
                <OwnerBadge owner={s.owner} listName={listName(s.owner.blocklistId)} />
              </td>
              <td className="text-xs">{s.family && FAMILY_LABELS[s.family]}</td>
              <td className="text-right tabular-nums">{s.entries.toLocaleString(i18n.language)}</td>
              <td className="text-xs">
                <RulesCell set={s} />
              </td>
              <td className="text-right">
                <Button size="sm" variant="secondary" disabled={s.entries === 0} onClick={() => setOpen(s)}>
                  {t('firewallSets.addresses')}
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={open !== null} title={open?.name ?? ''} size="lg" onClose={() => setOpen(null)}>
        {open && <SetEntries hostId={hostId} ids={[open.id]} />}
      </Modal>
    </div>
  );
}
