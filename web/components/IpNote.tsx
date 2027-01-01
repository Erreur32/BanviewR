import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type IpNote, type IpNoteFields, type IpTag, TAG_COLORS, type TagColor } from '../../shared/ipNotes.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { errorText } from '../errors.ts';
import { notify } from '../stores/notificationStore.ts';
import { inputClass } from './fields.tsx';
import { Button, Card, ConfirmButton, ErrorText, Modal, TextField } from './ui.tsx';

// Comments and tags on an address, for any page that lists addresses

const tagsQuery = { queryKey: ['ip-tags'], queryFn: () => api.get<{ tags: IpTag[] }>('/ip-tags') };
const colorOf = (color: TagColor) => `var(--color-${color})`;

const notesQuery = { queryKey: ['ip-notes'], queryFn: () => api.get<{ notes: IpNote[] }>('/ip-notes') };

// The note of any address, an empty one when nobody wrote about it
export function useNoteOf() {
  const notes = useQuery(notesQuery).data?.notes;
  const byEntry = useMemo(() => new Map(notes?.map((note) => [note.entry, note])), [notes]);
  return (entry: string): IpNote => byEntry.get(entry) ?? { entry, comment: '', tags: [] };
}

// Every page showing notes, after one changed
export function useRefreshNotes() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [tagsQuery.queryKey, notesQuery.queryKey, ['all', 'ignoreip']].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

export const noteFields = (note: Omit<IpNote, 'entry'> | null): IpNoteFields => ({
  comment: note?.comment ?? '',
  tagIds: note?.tags.map((tag) => tag.id) ?? [],
});

// Nothing changes in fail2ban: open in read-only mode too
export const useCanWriteNotes = () => useCurrentUser().role !== 'viewer';

export function TagChip({ tag }: Readonly<{ tag: Omit<IpTag, 'id'> }>) {
  const color = colorOf(tag.color);
  return (
    <span
      className="inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs"
      style={{ color, borderColor: color, background: `color-mix(in srgb, ${color} 12%, transparent)` }}
    >
      {tag.name}
    </span>
  );
}

// Not a form: it lives inside the one of the note
function NewTag({ onCreated, onCancel }: Readonly<{ onCreated: (tag: IpTag) => void; onCancel: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [color, setColor] = useState<TagColor>(TAG_COLORS[0]);
  const create = useMutation({
    mutationFn: () => api.post<{ tag: IpTag }>('/ip-tags', { name: name.trim(), color }),
    onSuccess: async ({ tag }) => {
      await queryClient.invalidateQueries({ queryKey: tagsQuery.queryKey });
      onCreated(tag);
    },
  });
  const ready = name.trim() !== '' && !create.isPending;
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-border p-3">
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <div className="flex flex-wrap items-center gap-3">
        <input
          // biome-ignore lint/a11y/noAutofocus: opened by a click on "new tag"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (ready) create.mutate();
          }}
          maxLength={30}
          placeholder={t('ipNote.tagName')}
          aria-label={t('ipNote.tagName')}
          className={`${inputClass} w-48`}
        />
        <span className="flex gap-1.5">
          {TAG_COLORS.map((c, i) => (
            <button
              key={c}
              type="button"
              aria-label={t('ipNote.color', { number: i + 1 })}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
              className={`size-6 rounded-full border-2 ${c === color ? 'border-text' : 'border-transparent'}`}
              style={{ background: colorOf(c) }}
            />
          ))}
        </span>
        {name.trim() && <TagChip tag={{ name: name.trim(), color }} />}
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={!ready} onClick={() => create.mutate()}>
          {t('ipNote.createTag')}
        </Button>
        <Button size="sm" variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

// An admin's list of every tag, each with its delete button
function TagCleanup({ tags, onDeleted }: Readonly<{ tags: IpTag[]; onDeleted: (id: number) => void }>) {
  const { t } = useTranslation();
  const refresh = useRefreshNotes();
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/ip-tags/${id}`),
    onSuccess: (_, id) => onDeleted(id),
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: refresh,
  });
  return (
    <div className="mt-3 rounded-lg border border-border p-3">
      <p className="mb-2 text-xs text-muted">{t('ipNote.deleteHint')}</p>
      <ul className="space-y-1.5">
        {tags.map((tag) => (
          <li key={tag.id} className="flex items-center justify-between gap-2">
            <TagChip tag={tag} />
            <ConfirmButton
              size="sm"
              variant="danger"
              confirmLabel={t('common.confirm')}
              disabled={remove.isPending}
              onConfirm={() => remove.mutate(tag.id)}
            >
              {t('common.delete')}
            </ConfirmButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

// The comment and the tags, inside any form
export function NoteInputs({
  value,
  onChange,
}: Readonly<{ value: IpNoteFields; onChange: (value: IpNoteFields) => void }>) {
  const { t } = useTranslation();
  const isAdmin = useCurrentUser().role === 'admin';
  const tags = useQuery(tagsQuery).data?.tags ?? [];
  const [panel, setPanel] = useState<'new' | 'delete' | null>(null);
  const { tagIds } = value;
  const without = (id: number) => tagIds.filter((other) => other !== id);
  const pick = (ids: number[]) => onChange({ ...value, tagIds: ids });
  return (
    <>
      <TextField
        label={t('ipNote.comment')}
        hint={t('ipNote.commentHint')}
        value={value.comment}
        onChange={(e) => onChange({ ...value, comment: e.target.value })}
        maxLength={200}
        autoComplete="off"
      />
      <fieldset className="mb-4">
        <legend className="mb-1.5 font-medium text-sm">{t('ipNote.tags')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          {tags.map((tag) => {
            const on = tagIds.includes(tag.id);
            return (
              <label
                key={tag.id}
                className={`cursor-pointer rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${on ? '' : 'opacity-45 hover:opacity-80'}`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  disabled={!on && tagIds.length >= 10}
                  onChange={() => pick(on ? without(tag.id) : [...tagIds, tag.id])}
                />
                <span aria-hidden="true" className="mr-1 text-xs">
                  {on && '✓'}
                </span>
                <TagChip tag={tag} />
              </label>
            );
          })}
          <Button size="sm" variant="secondary" onClick={() => setPanel(panel === 'new' ? null : 'new')}>
            {t('ipNote.newTag')}
          </Button>
          {isAdmin && tags.length > 0 && (
            <button
              type="button"
              className="text-xs text-muted hover:text-text hover:underline"
              onClick={() => setPanel(panel === 'delete' ? null : 'delete')}
            >
              {t('ipNote.deleteTags')}
            </button>
          )}
        </div>
        {panel === 'new' && (
          <NewTag
            onCancel={() => setPanel(null)}
            onCreated={(tag) => {
              if (tagIds.length < 10) pick([...tagIds, tag.id]);
              setPanel(null);
            }}
          />
        )}
        {panel === 'delete' && <TagCleanup tags={tags} onDeleted={(id) => pick(without(id))} />}
      </fieldset>
    </>
  );
}

function NoteForm({ note, onDone }: Readonly<{ note: IpNote; onDone: () => void }>) {
  const { t } = useTranslation();
  const refresh = useRefreshNotes();
  const [fields, setFields] = useState(() => noteFields(note));
  const save = useMutation({
    mutationFn: () => api.put('/ip-notes', { entry: note.entry, ...fields }),
    onSuccess: () => {
      notify('success', t('ipNote.saved'));
      onDone();
    },
    onSettled: refresh,
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <NoteInputs value={fields} onChange={setFields} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

export function NoteModal({ note, onClose }: Readonly<{ note: IpNote | null; onClose: () => void }>) {
  const { t } = useTranslation();
  return (
    <Modal open={note !== null} title={note && t('ipNote.title', { entry: note.entry })} onClose={onClose}>
      {note && <NoteForm key={note.entry} note={note} onDone={onClose} />}
    </Modal>
  );
}

// The two cells of a table row, the comment taking the room left, then the tags: a click on either opens the note
export function NoteCells({ note, onEdit }: Readonly<{ note: IpNote; onEdit: ((note: IpNote) => void) | null }>) {
  const { t } = useTranslation();
  const tags = (
    <span className="flex flex-wrap gap-1">
      {note.tags.map((tag) => (
        <TagChip key={tag.id} tag={tag} />
      ))}
    </span>
  );
  if (!onEdit) {
    return (
      <>
        <td className="w-full max-w-0 min-w-72 truncate" title={note.comment}>
          {note.comment}
        </td>
        <td>{tags}</td>
      </>
    );
  }
  const add = 'text-xs text-muted hover:text-accent';
  return (
    <>
      <td className="w-full max-w-0 min-w-72">
        <button
          type="button"
          onClick={() => onEdit(note)}
          title={note.comment || undefined}
          className={`block w-full truncate text-left ${note.comment ? 'hover:text-accent' : add}`}
        >
          {note.comment || t('ipNote.addComment')}
        </button>
      </td>
      <td>
        <button
          type="button"
          onClick={() => onEdit(note)}
          aria-label={t('ipNote.title', { entry: note.entry })}
          className={add}
        >
          {note.tags.length > 0 ? tags : t('ipNote.addTag')}
        </button>
      </td>
    </>
  );
}

// On an address's own page
export function NoteCard({ ip }: Readonly<{ ip: string }>) {
  const { t } = useTranslation();
  const canWrite = useCanWriteNotes();
  const note = useNoteOf()(ip);
  const [editing, setEditing] = useState<IpNote | null>(null);
  const empty = !note.comment && note.tags.length === 0;
  if (empty && !canWrite) return null;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          {empty && <p className="text-muted">{t('ipNote.none')}</p>}
          {note.comment && <p className="break-words">{note.comment}</p>}
          {note.tags.length > 0 && (
            <p className="flex flex-wrap gap-1">
              {note.tags.map((tag) => (
                <TagChip key={tag.id} tag={tag} />
              ))}
            </p>
          )}
        </div>
        {canWrite && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(note)}>
            {t(empty ? 'ipNote.add' : 'common.edit')}
          </Button>
        )}
      </div>
      <NoteModal note={editing} onClose={() => setEditing(null)} />
    </Card>
  );
}
