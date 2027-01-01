import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostGroup } from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { NavIcon } from '../components/NavIcon.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Button, ConfirmButton, ErrorText, HelpTitle, Modal, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

// Library cards: wide enough for a reason on one or two lines, one per row on a phone
export const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3';

const groupsKey = ['config', 'groups'];
export const groupsQuery = {
  queryKey: groupsKey,
  queryFn: () => api.get<{ groups: HostGroup[] }>('/config/groups'),
};
const templatesKey = ['config', 'templates'];

// Ticked ids among a list of named items (instances, groups)
export function CheckList({
  legend,
  items,
  value,
  onChange,
}: Readonly<{
  legend: string;
  items: { id: number; name: string; note?: string }[];
  value: number[];
  onChange: (ids: number[]) => void;
}>) {
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 text-muted">{legend}</legend>
      {items.map((item) => (
        <label key={item.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={value.includes(item.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, item.id] : value.filter((id) => id !== item.id))}
          />
          {item.name}
          {item.note && <span className="text-xs text-muted">{item.note}</span>}
        </label>
      ))}
    </fieldset>
  );
}

// One line of a card: its label in a fixed column, so values start at the same place on every card
export function CardField({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-baseline gap-x-2 text-xs">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

// What is wrong, then why: only the first part in red
export function Reason({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  const { t } = useTranslation();
  return (
    <p className="text-xs break-words">
      <span className="font-medium text-danger">{label}</span>
      {t('library.sep')}
      {children}
    </p>
  );
}

const useHostName = () => {
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  return (id: number) => hosts.find((h) => h.id === id)?.name ?? `#${id}`;
};

// Name and members, for a new group or an existing one
function GroupForm({ group, onClose }: Readonly<{ group: HostGroup | null; onClose: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const [name, setName] = useState(group?.name ?? '');
  const [hostIds, setHostIds] = useState(group?.hostIds ?? []);
  const save = useMutation({
    mutationFn: () =>
      group ? api.put(`/config/groups/${group.id}`, { name, hostIds }) : api.post('/config/groups', { name, hostIds }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: groupsKey });
      queryClient.invalidateQueries({ queryKey: templatesKey });
      notify('success', t('library.groups.saved', { name }));
      onClose();
    },
  });
  return (
    <div className="space-y-3 text-sm">
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <TextField
        label={t('library.groups.name')}
        hint={t('library.groups.nameHint')}
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
      />
      <CheckList legend={t('library.groups.members')} items={hosts} value={hostIds} onChange={setHostIds} />
      <div className="flex gap-2">
        <Button disabled={save.isPending || !name.trim()} onClick={() => save.mutate()}>
          {t('common.save')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

function GroupCard({ group }: Readonly<{ group: HostGroup }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const nameOf = useHostName();
  const canWrite = useCanChangeFail2ban('admin');
  const [editing, setEditing] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.delete(`/config/groups/${group.id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: groupsKey });
      queryClient.invalidateQueries({ queryKey: templatesKey });
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border bg-bg1 p-3 text-sm">
      <div className="flex min-h-8 items-start justify-between gap-2">
        <p className="truncate font-semibold">{group.name}</p>
        {canWrite && (
          <div className="flex shrink-0 gap-1">
            <Button
              size="icon"
              variant="secondary"
              aria-label={t('library.groups.edit')}
              title={t('library.groups.edit')}
              onClick={() => setEditing(true)}
            >
              <NavIcon name="edit" />
            </Button>
            <ConfirmButton
              size="icon"
              aria-label={t('library.groups.remove')}
              title={t('library.groups.remove')}
              confirmLabel={t('library.removeConfirm')}
              disabled={remove.isPending}
              onConfirm={() => remove.mutate()}
            >
              <NavIcon name="trash" />
            </ConfirmButton>
          </div>
        )}
      </div>
      <dl>
        <CardField label={t('library.groups.members')}>
          <ul className="flex flex-wrap gap-1">
            {group.hostIds.map((id) => (
              <li key={id} className="rounded-full border border-border px-2 py-0.5 text-xs">
                {nameOf(id)}
              </li>
            ))}
            {group.hostIds.length === 0 && <li className="text-xs text-muted">{t('library.groups.empty')}</li>}
          </ul>
        </CardField>
      </dl>
      <Modal
        open={editing}
        title={t('library.groups.editTitle', { name: group.name })}
        onClose={() => setEditing(false)}
      >
        {editing && <GroupForm group={group} onClose={() => setEditing(false)} />}
      </Modal>
    </section>
  );
}

export function GroupsSection() {
  const { t } = useTranslation();
  const canWrite = useCanChangeFail2ban('admin');
  const groups = useQuery(groupsQuery);
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          <HelpTitle help={t('library.groups.intro')}>{t('library.groups.title')}</HelpTitle>
        </h2>
        {canWrite && (
          <Button size="sm" onClick={() => setAdding(true)}>
            + {t('library.groups.add')}
          </Button>
        )}
      </div>
      <QueryStatus query={groups} />
      <div className={CARD_GRID}>
        {groups.data?.groups.map((g) => (
          <GroupCard key={g.id} group={g} />
        ))}
      </div>
      <Modal open={adding} title={t('library.groups.addTitle')} onClose={() => setAdding(false)}>
        {adding && <GroupForm group={null} onClose={() => setAdding(false)} />}
      </Modal>
    </div>
  );
}
