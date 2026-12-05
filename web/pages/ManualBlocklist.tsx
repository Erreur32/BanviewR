import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BlocklistRow, HoldingResult, ManualAddResult, ManualEntryRow } from '../../shared/blocklists.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { Badge, Button, Card, ErrorText, SelectField, Table, TextAreaField, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { useHostWritable } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

export const manualKey = (hostId: number) => ['hosts', hostId, 'blocklists', 'manual'];
const EXPIRY_DAYS = [1, 7, 30, 90, 365];
// A file read in the browser: the server takes 200 000 characters at once
const FILE_MAX_BYTES = 200_000;

type ManualList = { blocklist: BlocklistRow | null; entries: ManualEntryRow[]; total: number };

// One address or a pasted list goes in; the server says what it refused and why
function AddForm({ hostId }: { hostId: number }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [comment, setComment] = useState('');
  const [days, setDays] = useState('');
  const [result, setResult] = useState<ManualAddResult | null>(null);
  const add = useMutation({
    mutationFn: () =>
      api.post<ManualAddResult>(`/hosts/${hostId}/blocklists/manual/entries`, {
        text,
        comment: comment || null,
        expiresInDays: days ? Number(days) : null,
      }),
    onSuccess: (done) => {
      setResult(done);
      notify('success', t('manual.addedToast', { added: done.added, already: done.already }));
      if (done.refusedTotal === 0) setText('');
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId, 'blocklists'] });
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    setResult(null);
    add.mutate();
  }
  function load(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > FILE_MAX_BYTES) {
      notify('error', t('manual.fileTooBig'));
      return;
    }
    file.text().then(setText);
  }

  return (
    <form onSubmit={submit}>
      <ErrorText>{add.error && errorText(t, add.error)}</ErrorText>
      <TextAreaField
        label={t('manual.entries')}
        hint={t('manual.entriesHint')}
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'203.0.113.7\n198.51.100.0/24'}
        required
      />
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField
          label={t('manual.comment')}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={200}
        />
        <SelectField label={t('manual.expiry')} value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="">{t('manual.never')}</option>
          {EXPIRY_DAYS.map((d) => (
            <option key={d} value={d}>
              {t('manual.days', { count: d })}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={add.isPending || !text.trim()}>
          {t('manual.add')}
        </Button>
        <label className="cursor-pointer text-sm text-accent hover:underline">
          {t('manual.importFile')}
          <input type="file" accept=".txt,.csv,.list,text/plain" className="sr-only" onChange={load} />
        </label>
      </div>
      {result && result.refusedTotal > 0 && (
        <div className="mt-3 rounded-md border border-border p-3 text-sm">
          <p className="mb-1 text-muted">{t('manual.refusedTitle', { count: result.refusedTotal })}</p>
          <ul className="space-y-0.5">
            {result.refused.map((r) => (
              <li key={`${r.entry}-${r.problem}`}>
                <span className="font-mono">{r.entry}</span>{' '}
                <span className="text-muted">{t(`manual.problem.${r.problem}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

function EntryRow({ hostId, row, canWrite }: { hostId: number; row: ManualEntryRow; canWrite: boolean }) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.delete(`/hosts/${hostId}/blocklists/manual/entries/${row.id}`),
    onSuccess: () => notify('success', t('manual.removed', { entry: row.entry })),
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['hosts', hostId, 'blocklists'] }),
  });
  return (
    <tr>
      <td className="font-mono">{row.entry}</td>
      <td className="whitespace-normal text-muted">{row.comment}</td>
      <td className="text-muted">{row.addedBy}</td>
      <td className="text-muted">{formatDate(row.createdAt)}</td>
      <td className="text-muted">{row.expiresAt ? formatDate(row.expiresAt) : t('manual.never')}</td>
      {canWrite && (
        <td className="text-right">
          <Button size="sm" variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t('manual.remove')}
          </Button>
        </td>
      )}
    </tr>
  );
}

// The instance's own list: what people block by hand, kept in BanviewR's database
export function ManualBlocklistCard({ hostId }: { hostId: number }) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const roleCanWrite = useCanChangeFail2ban();
  const hostWritable = useHostWritable(hostId, 'blocklists');
  const canWrite = roleCanWrite && hostWritable;
  const manual = useQuery({
    queryKey: [...manualKey(hostId), search],
    queryFn: () => api.get<ManualList>(`/hosts/${hostId}/blocklists/manual?search=${encodeURIComponent(search)}`),
    placeholderData: (previous) => previous,
  });
  const list = manual.data?.blocklist;
  const rows = manual.data?.entries ?? [];
  const total = manual.data?.total ?? 0;
  const columns = [
    t('manual.entry'),
    t('manual.comment'),
    t('manual.addedBy'),
    t('manual.addedAt'),
    t('manual.expiry'),
  ];

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {t('manual.title')}
          {list && (
            <Badge tone={list.enabled ? 'ok' : 'neutral'}>{t(list.enabled ? 'blocklists.on' : 'blocklists.off')}</Badge>
          )}
          {list && <span className="font-mono text-xs text-muted">{list.set}</span>}
        </span>
      }
    >
      <p className="mb-3 text-sm text-muted">{t('manual.intro')}</p>
      <ErrorText>{manual.error && errorText(t, manual.error)}</ErrorText>
      {canWrite && <AddForm hostId={hostId} />}
      {list && (
        <div className="mt-4 space-y-3">
          <div className="max-w-sm">
            <TextField
              label={t('manual.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={64}
            />
          </div>
          {rows.length === 0 ? (
            <p className="text-sm text-muted">{t(search ? 'manual.noMatch' : 'manual.empty')}</p>
          ) : (
            <>
              <Table columns={canWrite ? [...columns, ''] : columns}>
                {rows.map((row) => (
                  <EntryRow key={row.id} hostId={hostId} row={row} canWrite={canWrite} />
                ))}
              </Table>
              {total > rows.length && (
                <p className="text-xs text-muted">
                  {t('manual.firstOf', {
                    shown: rows.length.toLocaleString(i18n.language),
                    total: total.toLocaleString(i18n.language),
                  })}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}

// On the address page: the lists of the instance holding it, and a way in or out of the manual one
export function IpBlocklistsCard({ hostId, ip }: { hostId: number; ip: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const roleCanWrite = useCanChangeFail2ban();
  const hostWritable = useHostWritable(hostId, 'blocklists');
  const canWrite = roleCanWrite && hostWritable;
  const key = ['hosts', hostId, 'blocklists', 'holding', ip];
  const holding = useQuery({
    queryKey: key,
    queryFn: () => api.get<HoldingResult>(`/hosts/${hostId}/ips/${encodeURIComponent(ip)}/blocklists`),
  });
  const options = {
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['hosts', hostId, 'blocklists'] }),
  };
  const add = useMutation({
    mutationFn: () => api.post<ManualAddResult>(`/hosts/${hostId}/blocklists/manual/entries`, { text: ip }),
    onSuccess: (done) => {
      const refused = done.refused[0];
      if (refused) notify('error', t(`manual.problem.${refused.problem}`));
      else notify('success', t('manual.blocked', { entry: ip }));
    },
    ...options,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/hosts/${hostId}/blocklists/manual/entries/${id}`),
    onSuccess: () => notify('success', t('manual.removed', { entry: ip })),
    ...options,
  });
  const lists = holding.data?.lists ?? [];
  const entries = holding.data?.entries ?? [];
  const ipv4 = !ip.includes(':') || ip.toLowerCase().startsWith('::ffff:');

  return (
    <Card title={t('manual.ipCardTitle')}>
      <ErrorText>{holding.error && errorText(t, holding.error)}</ErrorText>
      {holding.data && (
        <div className="space-y-3 text-sm">
          {lists.length === 0 ? (
            <p className="text-muted">{t('manual.inNoList')}</p>
          ) : (
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-muted">{t('manual.inLists')}</span>
              {lists.map((l) => (
                <Badge key={l.id} tone="danger">
                  {l.kind === 'manual' ? t('manual.title') : l.name}
                </Badge>
              ))}
            </p>
          )}
          {entries.map((e) => (
            <p key={e.id} className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{e.entry}</span>
              {e.comment && <span className="text-muted">« {e.comment} »</span>}
              {canWrite && (
                <Button size="sm" variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}>
                  {t('manual.remove')}
                </Button>
              )}
            </p>
          ))}
          {canWrite && ipv4 && entries.length === 0 && (
            <Button size="sm" variant="danger" disabled={add.isPending} onClick={() => add.mutate()}>
              {t('manual.addThis')}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
