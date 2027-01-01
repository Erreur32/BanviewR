import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AllowChange, AllowChangeResult, AllowCompare } from '../../shared/allowlist.ts';
import { type AllowEntry, hostChanges } from '../allowGroups.ts';
import { ApiError, api } from '../api.ts';
import { NoteInputs, noteFields, useRefreshNotes } from '../components/IpNote.tsx';
import { Button, CheckboxField, ErrorText, Notice, TextField } from '../components/ui.tsx';
import { configAccess } from '../configAccess.ts';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

// What the form starts from: an entry of the list, or an address to allow on some instances
export type AllowDraft = { entry: string; known: AllowEntry | null; mine?: boolean; hostIds: number[] };

export function AllowlistForm({
  draft,
  hosts,
  onDone,
}: Readonly<{ draft: AllowDraft; hosts: AllowCompare['hosts']; onDone: () => void }>) {
  const { t } = useTranslation();
  const refresh = useRefreshNotes();
  const rows = useQuery(hostsQuery).data?.hosts;
  const { known } = draft;
  const on = known?.on ?? [];
  const [entry, setEntry] = useState(draft.entry);
  const [name, setName] = useState(known?.name ?? '');
  const [mine, setMine] = useState(draft.mine ?? known?.mine ?? false);
  const [note, setNote] = useState(() => noteFields(known));
  const [ticked, setTicked] = useState(() => new Set([...on.map((o) => o.hostId), ...draft.hostIds]));
  const [touched, setTouched] = useState(() => new Set(draft.hostIds));
  const changes = hostChanges(on, ticked, touched);
  const nameOf = (id: number) => hosts.find((h) => h.hostId === id)?.name ?? `#${id}`;

  const save = useMutation({
    mutationFn: (body: AllowChange) => api.post<AllowChangeResult>('/all/ignoreip', body),
    onSuccess: ({ results }) => {
      if (results.length === 0) notify('success', t('allowlist.saved'));
      for (const r of results) {
        if (r.error) notify('error', t('allowlist.failed', { name: r.name, error: r.error }));
        else if (!r.persisted) notify('warning', t('allowlist.notKept', { name: r.name }));
        else notify('success', t('allowlist.done', { name: r.name, count: r.jails }));
      }
      onDone();
    },
    onSettled: refresh,
  });

  const refused = save.error instanceof ApiError && save.error.code === 'VALIDATION';

  function toggle(id: number) {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    setTicked(next);
    setTouched(new Set(touched).add(id));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ entry: entry.trim(), name: name.trim(), mine, note, ...changes });
      }}
    >
      <ErrorText>{save.error && (refused ? t('allowlist.form.refused') : errorText(t, save.error))}</ErrorText>
      {!known && (
        <TextField
          label={t('allowlist.form.entry')}
          hint={t('allowlist.form.entryHint')}
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          maxLength={64}
          autoComplete="off"
          required
        />
      )}
      <TextField
        label={t('allowlist.form.name')}
        hint={t('allowlist.form.nameHint')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={60}
        autoComplete="off"
      />
      <NoteInputs value={note} onChange={setNote} />
      {(!known || known.info.kind === 'public') && (
        <div className="mb-4">
          <CheckboxField label={t('allowlist.form.mine')} checked={mine} onChange={(e) => setMine(e.target.checked)} />
        </div>
      )}
      <fieldset className="mb-4">
        <legend className="mb-1 text-sm text-muted">{t('allowlist.form.hosts')}</legend>
        <div className="space-y-1.5">
          {hosts.map((h) => {
            const host = rows?.find((r) => r.id === h.hostId);
            const closed = configAccess({ purpose: 'edit', readOnly: false, role: 'admin', host }).blocked.length > 0;
            const held = on.find((o) => o.hostId === h.hostId);
            return (
              <div key={h.hostId} className="flex flex-wrap items-center gap-2">
                <CheckboxField
                  label={h.name}
                  checked={ticked.has(h.hostId)}
                  disabled={closed || h.error !== null}
                  onChange={() => toggle(h.hostId)}
                />
                {(closed || h.error) && (
                  <span className="text-xs text-muted">({h.error ?? t('allowlist.form.cannot')})</span>
                )}
                {held && !held.all && (
                  <span className="text-xs text-muted">
                    ({t('allowlist.form.partialHint', { count: held.jails.length, total: h.jails })})
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-muted">{t('allowlist.form.hostsHint')}</p>
      </fieldset>
      {changes.removeFrom.length > 0 && (
        <div className="mb-4">
          <Notice>{t('allowlist.form.removeWarn', { hosts: changes.removeFrom.map(nameOf).join(', ') })}</Notice>
        </div>
      )}
      {changes.addTo.length + changes.removeFrom.length > 0 && (
        <p className="mb-4 text-xs text-muted">{t('allowlist.form.perJail')}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending || !entry.trim()}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
