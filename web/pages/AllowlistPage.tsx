import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AllowCompare, AllowYou } from '../../shared/allowlist.ts';
import { type AllowEntry, type AllowGroup, groupEntries } from '../allowGroups.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { Flag } from '../components/IpOrigin.tsx';
import { ProviderIcon } from '../components/ProviderIcon.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Card, Modal } from '../components/ui.tsx';
import { type AllowDraft, AllowlistForm } from './AllowlistForm.tsx';

const YOU_TONES = { safe: 'ok', exposed: 'warn', unknown: 'neutral' } as const;
const NEW: AllowDraft = { entry: '', known: null, hostIds: [] };

function youText(you: AllowYou) {
  if (you.state !== 'exposed') return `allowlist.you.${you.state}`;
  return you.remote ? 'allowlist.you.exposedRemote' : 'allowlist.you.exposedLocal';
}

function addressText({ allowed, needed }: AllowYou['addresses'][number]) {
  if (allowed) return 'allowlist.you.allowed';
  return needed ? 'allowlist.you.missing' : 'allowlist.you.optional';
}

// One machine: would it ban the reader, with which address it sees them, and the button that fixes it
function YouRow({
  you,
  name,
  onFix,
}: Readonly<{ you: AllowYou; name: string; onFix: ((draft: AllowDraft) => void) | null }>) {
  const { t } = useTranslation();
  const { state, suggest, hostId } = you;
  const draft = { ...NEW, entry: suggest ?? '', mine: state === 'unknown', hostIds: [hostId] };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex w-full items-center gap-2 sm:w-56">
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <Badge tone={YOU_TONES[state]}>{t(`allowlist.you.state.${state}`)}</Badge>
      </div>
      <div className="min-w-0 flex-1 basis-64 text-sm">
        <p>{t(youText(you))}</p>
        {you.addresses.map((a) => (
          <p key={a.address} className="break-all text-xs text-muted">
            <span className="font-mono">{a.address}</span> ({t(addressText(a))})
          </p>
        ))}
      </div>
      {onFix && state !== 'safe' && (
        <Button size="sm" onClick={() => onFix(draft)}>
          {suggest ? t('allowlist.you.fix', { entry: suggest }) : t('allowlist.you.mark')}
        </Button>
      )}
    </li>
  );
}

function EntryRow({
  entry: e,
  data,
  onEdit,
}: Readonly<{ entry: AllowEntry; data: AllowCompare; onEdit: ((draft: AllowDraft) => void) | null }>) {
  const { t } = useTranslation();
  const about = [t(`allowlist.kind.${e.info.kind}`), e.info.org ?? e.info.provider].filter(Boolean);
  const hostOf = (id: number) => data.hosts.find((h) => h.hostId === id);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
      <ProviderIcon info={e.info} />
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-2">
          {e.name && <span className="font-medium">{e.name}</span>}
          <span className={`break-all font-mono text-sm ${e.name ? 'text-muted' : ''}`}>{e.entry}</span>
          {e.mine && <Badge tone="accent">{t('allowlist.mine')}</Badge>}
        </div>
        <p className="text-xs text-muted">
          {about.join(', ')} {e.info.country && <Flag code={e.info.country} />}
        </p>
        {data.alerts
          .filter((a) => a.entry === e.entry)
          .map((a) => (
            <p key={a.kind} className="text-xs text-warn">
              {t(`allowlist.alert.${a.kind}`, { provider: e.info.provider })}
            </p>
          ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {e.on.map((o) => {
          const name = hostOf(o.hostId)?.name ?? `#${o.hostId}`;
          const partial = { name, count: o.jails.length, total: hostOf(o.hostId)?.jails ?? 0 };
          return (
            <span key={o.hostId} title={o.jails.join(', ')}>
              <Badge tone={o.all ? 'ok' : 'neutral'}>{o.all ? name : t('allowlist.partial', partial)}</Badge>
            </span>
          );
        })}
        {onEdit && (
          <Button size="sm" variant="secondary" onClick={() => onEdit({ entry: e.entry, known: e, hostIds: [] })}>
            {t('allowlist.edit')}
          </Button>
        )}
      </div>
    </li>
  );
}

function Group({
  group,
  entries,
  data,
  open,
  onEdit,
}: Readonly<{
  group: AllowGroup;
  entries: AllowEntry[];
  data: AllowCompare;
  open: boolean;
  onEdit: ((draft: AllowDraft) => void) | null;
}>) {
  const { t } = useTranslation();
  return (
    <details open={open} className="rounded-md border border-border bg-bg1">
      <summary className="cursor-pointer px-4 py-3">
        <span className="font-semibold">{t(`allowlist.group.${group}`)}</span>{' '}
        <span className="text-sm text-muted">({t('allowlist.count', { count: entries.length })})</span>
        <span className="mt-0.5 block text-xs text-muted">{t(`allowlist.groupHint.${group}`)}</span>
      </summary>
      <ul className="divide-y divide-border border-t border-border">
        {entries.map((e) => (
          <EntryRow key={e.entry} entry={e} data={data} onEdit={onEdit} />
        ))}
      </ul>
    </details>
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
  const groups = data ? groupEntries(data.entries, search) : [];
  const flagged = new Set(data?.alerts.map((a) => a.entry));
  const searching = search.trim() !== '';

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
          <Card title={t('allowlist.you.title')}>
            <ul className="divide-y divide-border">
              {data.hosts.map((h) => {
                const you = data.you.find((y) => y.hostId === h.hostId);
                if (you) return <YouRow key={h.hostId} you={you} name={h.name} onFix={canEdit ? setDraft : null} />;
                return (
                  <li key={h.hostId} className="py-3 text-sm first:pt-0 last:pb-0">
                    <span className="font-medium">{h.name}</span>{' '}
                    <span className="text-danger">{t('allowlist.unread', { error: h.error })}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('allowlist.search')}
            aria-label={t('allowlist.search')}
            className="w-full max-w-sm rounded-md border border-border bg-bg0 px-2.5 py-1.5 text-sm outline-none focus:border-accent"
          />
          {groups.length === 0 && (
            <p className="text-sm text-muted">{t(searching ? 'allowlist.empty' : 'allowlist.none')}</p>
          )}
          {groups.map(({ group, entries }) => (
            <Group
              // Opened again when a search starts: what it found must show
              key={`${group}-${searching}`}
              group={group}
              entries={entries}
              data={data}
              open={searching || group === 'public' || entries.some((e) => flagged.has(e.entry))}
              onEdit={canEdit ? setDraft : null}
            />
          ))}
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
