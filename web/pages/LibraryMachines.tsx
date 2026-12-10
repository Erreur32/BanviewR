import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  actionOf,
  FIREWALL_TOOLS,
  type HostGroup,
  type MachineEntry,
  type MachineProfile,
  missingTools,
  toolsFor,
} from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { useHost } from '../components/HostSwitch.tsx';
import { NavIcon } from '../components/NavIcon.tsx';
import { Button, ConfirmButton, ErrorText, Modal, SelectField, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

// Library cards: wide enough for a reason on one or two lines, one per row on a phone
export const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3';

export const machinesKey = ['config', 'machines'];
export const groupsKey = ['config', 'groups'];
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

// One choice of banaction: the firewall actions of action.d, those this machine cannot run marked
function ActionSelect({
  label,
  hint,
  profile,
  value,
  onChange,
}: Readonly<{
  label: string;
  hint: string;
  profile: MachineProfile;
  value: string;
  onChange: (value: string) => void;
}>) {
  const { t } = useTranslation();
  // Shared parts (iptables-common, firewallcmd-common) are no action by themselves
  const choices = profile.actions.filter((a) => toolsFor(a).length > 0 && !a.endsWith('-common'));
  return (
    <SelectField label={label} hint={hint} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('library.machines.inherited')}</option>
      {choices.map((a) => {
        const missing = missingTools(a, profile.tools);
        return (
          <option key={a} value={a} disabled={missing.length > 0}>
            {missing.length ? `${a} (${t('library.machines.lacks', { tools: missing.join(', ') })})` : a}
          </option>
        );
      })}
    </SelectField>
  );
}

// The machine file: this machine's own banactions, every template jail inheriting them
function HostActionsForm({ machine, onClose }: Readonly<{ machine: MachineEntry; onClose: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const profile = machine.profile as MachineProfile;
  const [banaction, setBanaction] = useState(actionOf(profile.hostFile?.banaction ?? null) ?? '');
  const [allports, setAllports] = useState(actionOf(profile.hostFile?.banactionAllports ?? null) ?? '');
  const save = useMutation({
    mutationFn: () =>
      api.put(`/config/machines/${machine.hostId}`, {
        banaction: banaction || null,
        banactionAllports: allports || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: machinesKey });
      queryClient.invalidateQueries({ queryKey: templatesKey });
      notify('success', t('library.machines.saved'));
      onClose();
    },
  });
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">{t('library.machines.formIntro')}</p>
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <ActionSelect
        label="banaction"
        hint={t('library.machines.banactionHint', { current: profile.defaults.banaction ?? '-' })}
        profile={profile}
        value={banaction}
        onChange={setBanaction}
      />
      <ActionSelect
        label="banaction_allports"
        hint={t('library.machines.allportsHint', { current: profile.defaults.banactionAllports ?? '-' })}
        profile={profile}
        value={allports}
        onChange={setAllports}
      />
      <div className="flex gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {t('library.machines.apply')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

// The last firewall alignment recorded for the machine; opens its Firewall page
function AlignmentPill({ machine }: Readonly<{ machine: MachineEntry }>) {
  const { t } = useTranslation();
  const { choose } = useHost();
  const navigate = useNavigate();
  const formatDateTime = useFormatDateTime();
  const { alignment } = machine;
  const aligned = alignment?.state === 'aligned';
  let tone = 'border-border text-muted';
  if (alignment) tone = aligned ? 'border-ok/50 text-ok' : 'border-danger/50 text-danger';
  const title = alignment
    ? [
        ...alignment.kinds.map((k) => t(`library.machines.alignKinds.${k}`)),
        t('library.machines.alignChecked', { date: formatDateTime(alignment.checkedAt) }),
      ].join('\n')
    : t('library.machines.alignNone');
  let label = t('library.machines.alignUnknown');
  if (alignment)
    label = aligned
      ? t('library.machines.aligned')
      : t('library.machines.notAligned', { count: alignment.kinds.length });
  return (
    <button
      type="button"
      className={`w-fit rounded-full border px-2 py-0.5 text-xs hover:bg-bg2 ${tone}`}
      title={title}
      onClick={() => {
        choose(machine.hostId);
        void navigate({ to: '/firewall' });
      }}
    >
      {label}
    </button>
  );
}

function MachineCard({ machine }: Readonly<{ machine: MachineEntry }>) {
  const { t } = useTranslation();
  const nameOf = useHostName();
  const canWrite = useCanChangeFail2ban('admin');
  const [editing, setEditing] = useState(false);
  const { profile } = machine;
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border bg-bg1 p-3 text-sm">
      <div className="flex min-h-8 items-start justify-between gap-2">
        <p className="truncate font-semibold">{nameOf(machine.hostId)}</p>
        {canWrite && profile && (
          <Button
            size="icon"
            variant="secondary"
            aria-label={t('library.machines.edit')}
            title={t('library.machines.edit')}
            onClick={() => setEditing(true)}
          >
            <NavIcon name="edit" />
          </Button>
        )}
      </div>
      <AlignmentPill machine={machine} />
      {!profile && <p className="text-xs text-muted">{machine.error}</p>}
      {profile && (
        <>
          <dl className="space-y-1.5">
            {/* Firewall programs: present in the accent colour, absent struck through */}
            <CardField label={t('library.machines.tools')}>
              {profile.tools ? (
                <ul className="flex flex-wrap gap-1">
                  {FIREWALL_TOOLS.map((tool) => (
                    <li
                      key={tool}
                      className={`rounded-full border px-2 py-0.5 text-xs ${
                        profile.tools?.[tool] ? 'border-accent text-accent' : 'border-border text-muted line-through'
                      }`}
                      title={t(profile.tools?.[tool] ? 'library.machines.present' : 'library.machines.absent')}
                    >
                      {tool}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-muted">{t('library.machines.toolsUnknown')}</span>
              )}
            </CardField>
            <CardField label="banaction">
              <span className="font-mono">{actionOf(profile.defaults.banaction) ?? '-'}</span>
              {profile.hostFile && <span className="text-muted"> ({t('library.machines.ownFile')})</span>}
            </CardField>
          </dl>
          {machine.problems.map((p) => (
            <Reason key={`${p.jail}-${p.action}`} label={p.jail ?? `banaction ${p.action}`}>
              {t(p.jail ? 'library.machines.problemJail' : 'library.machines.problemDefault', {
                action: p.action,
                tools: p.missing.join(', '),
              })}
            </Reason>
          ))}
        </>
      )}
      <Modal
        open={editing}
        title={t('library.machines.formTitle', { name: nameOf(machine.hostId) })}
        onClose={() => setEditing(false)}
      >
        {editing && <HostActionsForm machine={machine} onClose={() => setEditing(false)} />}
      </Modal>
    </section>
  );
}

export function MachinesSection() {
  const { t } = useTranslation();
  const machines = useQuery({
    queryKey: machinesKey,
    queryFn: () => api.get<{ machines: MachineEntry[] }>('/config/machines'),
  });
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold">{t('library.machines.title')}</h2>
      <p className="text-xs text-muted">{t('library.machines.intro')}</p>
      <ErrorText>{machines.error && errorText(t, machines.error)}</ErrorText>
      {machines.isPending && <p className="text-muted">{t('common.loading')}</p>}
      <div className={CARD_GRID}>
        {machines.data?.machines.map((m) => (
          <MachineCard key={m.hostId} machine={m} />
        ))}
      </div>
    </div>
  );
}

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
        <h2 className="text-sm font-semibold">{t('library.groups.title')}</h2>
        {canWrite && (
          <Button size="sm" onClick={() => setAdding(true)}>
            + {t('library.groups.add')}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted">{t('library.groups.intro')}</p>
      <ErrorText>{groups.error && errorText(t, groups.error)}</ErrorText>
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
