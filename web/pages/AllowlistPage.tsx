import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AllowCompare, AllowYou } from '../../shared/allowlist.ts';
import { type AllowEntry, groupEntries } from '../allowGroups.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { HostTag } from '../components/HostTag.tsx';
import { Flag } from '../components/IpOrigin.tsx';
import { ProviderIcon } from '../components/ProviderIcon.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Modal, Table, Tabs } from '../components/ui.tsx';
import { ALLOW_TABS } from '../linkSearch.ts';
import { type AllowDraft, AllowlistForm } from './AllowlistForm.tsx';

const YOU_TONES = { safe: 'ok', exposed: 'warn', unknown: 'neutral' } as const;
type AllowTab = (typeof ALLOW_TABS)[number];
const NEW: AllowDraft = { entry: '', known: null, hostIds: [] };

function youText(you: AllowYou) {
  if (you.state !== 'exposed') return `allowlist.you.${you.state}`;
  return you.remote ? 'allowlist.you.exposedRemote' : 'allowlist.you.exposedLocal';
}

function addressText({ allowed, needed }: AllowYou['addresses'][number]) {
  if (allowed) return 'allowlist.you.allowed';
  return needed ? 'allowlist.you.missing' : 'allowlist.you.optional';
}

type Edit = ((draft: AllowDraft) => void) | null;

// One line per machine: would it ban the reader, with which address it sees them, and the button that fixes it
function YouRow({ you, onFix }: Readonly<{ you: AllowYou; onFix: Edit }>) {
  const { t } = useTranslation();
  const { state, suggest, hostId } = you;
  const draft = { ...NEW, entry: suggest ?? '', mine: state === 'unknown', hostIds: [hostId] };
  const text = t(youText(you));
  return (
    <tr>
      <td>
        <HostTag hostId={hostId} />
      </td>
      <td>
        <Badge tone={YOU_TONES[state]}>{t(`allowlist.you.state.${state}`)}</Badge>
      </td>
      <td className="w-full max-w-0 min-w-48 truncate" title={text}>
        {text}
      </td>
      <td className="text-xs text-muted">
        {you.addresses.map((a) => (
          <span key={a.address} className="mr-3" title={t(addressText(a))}>
            <span className="font-mono">{a.address}</span> (
            {t(a.allowed ? 'allowlist.you.allowed' : 'allowlist.you.missing')})
          </span>
        ))}
      </td>
      <td className="text-right">
        {onFix && state !== 'safe' && (
          <Button size="sm" onClick={() => onFix(draft)}>
            {suggest ? t('allowlist.you.fix', { entry: suggest }) : t('allowlist.you.mark')}
          </Button>
        )}
      </td>
    </tr>
  );
}

function YouTable({ data, onFix }: Readonly<{ data: AllowCompare; onFix: Edit }>) {
  const { t } = useTranslation();
  return (
    <Table
      columns={[
        t('allowlist.col.machine'),
        t('allowlist.col.state'),
        t('allowlist.col.what'),
        t('allowlist.col.yourAddress'),
        '',
      ]}
    >
      {data.hosts.map((h) => {
        const you = data.you.find((y) => y.hostId === h.hostId);
        if (you) return <YouRow key={h.hostId} you={you} onFix={onFix} />;
        return (
          <tr key={h.hostId}>
            <td>
              <HostTag hostId={h.hostId} />
            </td>
            <td colSpan={4} className="text-danger">
              {t('allowlist.unread', { error: h.error })}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

function EntryRow({ entry: e, data, onEdit }: Readonly<{ entry: AllowEntry; data: AllowCompare; onEdit: Edit }>) {
  const { t } = useTranslation();
  const about = [t(`allowlist.kind.${e.info.kind}`), e.info.org ?? e.info.provider].filter(Boolean).join(', ');
  const hostOf = (id: number) => data.hosts.find((h) => h.hostId === id);
  const alerts = data.alerts
    .filter((a) => a.entry === e.entry)
    .map((a) => t(`allowlist.alert.${a.kind}`, { provider: e.info.provider }))
    .join(' ');
  return (
    <tr>
      <td>
        <span className="flex items-center gap-2">
          <ProviderIcon info={e.info} />
          {e.name && <span className="font-medium">{e.name}</span>}
          <span className={`font-mono ${e.name ? 'text-muted' : ''}`}>{e.entry}</span>
          {e.mine && <Badge tone="accent">{t('allowlist.mine')}</Badge>}
        </span>
      </td>
      <td className="w-full max-w-0 min-w-56 truncate text-xs text-muted" title={`${about} ${alerts}`.trim()}>
        {about} {e.info.country && <Flag code={e.info.country} />}
        {alerts && <span className="ml-2 text-warn">{alerts}</span>}
      </td>
      <td>
        <span className="flex items-center gap-1.5">
          {e.on.map((o) => {
            const host = hostOf(o.hostId);
            const count = { name: host?.name ?? `#${o.hostId}`, count: o.jails.length, total: host?.jails ?? 0 };
            return (
              <span
                key={o.hostId}
                className="inline-flex items-center gap-1 text-xs text-muted"
                title={o.all ? o.jails.join(', ') : `${t('allowlist.partial', count)} (${o.jails.join(', ')})`}
              >
                <HostTag hostId={o.hostId} />
                {!o.all && `${count.count}/${count.total}`}
              </span>
            );
          })}
        </span>
      </td>
      <td className="text-right">
        {onEdit && (
          <Button size="sm" variant="secondary" onClick={() => onEdit({ entry: e.entry, known: e, hostIds: [] })}>
            {t('allowlist.edit')}
          </Button>
        )}
      </td>
    </tr>
  );
}

function EntryTable({ entries, data, onEdit }: Readonly<{ entries: AllowEntry[]; data: AllowCompare; onEdit: Edit }>) {
  const { t } = useTranslation();
  return (
    <Table columns={[t('allowlist.col.address'), t('allowlist.col.origin'), t('allowlist.col.machines'), '']}>
      {entries.map((e) => (
        <EntryRow key={e.entry} entry={e} data={data} onEdit={onEdit} />
      ))}
    </Table>
  );
}

// One tab for the reader's own safety, one per kind of address. A search looks in every kind: the
// tabs count what it found, and it opens the first one with a result
function AllowTabs({ data, search, onEdit }: Readonly<{ data: AllowCompare; search: string; onEdit: Edit }>) {
  const { t } = useTranslation();
  const atRisk = data.hosts.filter(
    (h) => (data.you.find((y) => y.hostId === h.hostId)?.state ?? 'exposed') === 'exposed',
  ).length;
  const asked = useSearch({ from: '/app/allowlist' }).tab;
  const [chosen, setChosen] = useState<AllowTab>(asked ?? (atRisk ? 'you' : 'public'));
  const searching = search.trim() !== '';
  const found = groupEntries(data.entries, search);
  const entriesOf = (tab: AllowTab) => found.find((g) => g.group === tab)?.entries ?? [];
  const flagged = new Set(data.alerts.map((a) => a.entry));
  // A kind with no address at all has no tab, the public one aside
  const kinds = new Set<AllowTab>(['you', 'public', ...groupEntries(data.entries, '').map((g) => g.group)]);
  const tabs = ALLOW_TABS.filter((id) => kinds.has(id));
  const known = kinds.has(chosen) ? chosen : 'public';
  const tab = searching && entriesOf(known).length === 0 ? (found[0]?.group ?? known) : known;
  const entries = entriesOf(tab);

  const extraOf = (id: AllowTab) => {
    if (id === 'you') return atRisk > 0 && <Badge tone="warn">{atRisk}</Badge>;
    const list = entriesOf(id);
    return <Badge tone={list.some((e) => flagged.has(e.entry)) ? 'warn' : 'neutral'}>{list.length}</Badge>;
  };
  let content = <EntryTable entries={entries} data={data} onEdit={onEdit} />;
  if (searching && found.length === 0) content = <p className="text-sm text-muted">{t('allowlist.empty')}</p>;
  else if (tab === 'you') content = <YouTable data={data} onFix={onEdit} />;
  else if (entries.length === 0) content = <p className="text-sm text-muted">{t('allowlist.none')}</p>;

  return (
    <>
      <Tabs
        label={t('allowlist.title')}
        tabs={tabs.map((id) => ({
          id,
          label: t(id === 'you' ? 'allowlist.you.tab' : `allowlist.group.${id}`),
          extra: <span className="ml-1.5">{extraOf(id)}</span>,
        }))}
        value={tab}
        onChange={setChosen}
      />
      <p className="text-xs text-muted">{t(tab === 'you' ? 'allowlist.you.hint' : `allowlist.groupHint.${tab}`)}</p>
      {content}
    </>
  );
}

export function AllowlistPage() {
  const { t } = useTranslation();
  const canEdit = useCanChangeFail2ban('admin');
  const compare = useQuery({
    queryKey: ['all', 'ignoreip'],
    queryFn: () => api.get<{ compare: AllowCompare }>('/all/ignoreip'),
  });
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<AllowDraft | null>(null);
  const data = compare.data?.compare;

  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('allowlist.title')}</h1>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={compare.isFetching} onClick={() => compare.refetch()}>
            {t('common.refresh')}
          </Button>
          {canEdit && data && (
            <Button size="sm" onClick={() => setDraft(NEW)}>
              {t('allowlist.add')}
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-muted">{t('allowlist.intro')}</p>
      <QueryStatus query={compare} />
      {data && (
        <>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('allowlist.search')}
            aria-label={t('allowlist.search')}
            className="w-full max-w-sm rounded-md border border-border bg-bg0 px-2.5 py-1.5 text-sm outline-none focus:border-accent"
          />
          <AllowTabs data={data} search={search} onEdit={canEdit ? setDraft : null} />
          <Modal
            open={draft !== null}
            title={draft?.known ? t('allowlist.form.editTitle', { entry: draft.entry }) : t('allowlist.form.addTitle')}
            onClose={() => setDraft(null)}
          >
            {draft && <AllowlistForm draft={draft} hosts={data.hosts} onDone={() => setDraft(null)} />}
          </Modal>
        </>
      )}
    </div>
  );
}
