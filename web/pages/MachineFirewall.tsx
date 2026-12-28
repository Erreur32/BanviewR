import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  actionOf,
  FIREWALL_TOOLS,
  type MachineEntry,
  type MachineProfile,
  missingTools,
  toolsFor,
} from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Button, Card, ErrorText, Intro, Modal, Notice, SelectField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import { CardField, Reason } from './LibraryGroups.tsx';

const machinesKey = ['config', 'machines'];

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
      queryClient.invalidateQueries({ queryKey: ['config', 'templates'] });
      queryClient.invalidateQueries({ queryKey: ['hosts', machine.hostId, 'firewall'] });
      notify('success', t('library.machines.saved'));
      onClose();
    },
  });
  return (
    <div className="space-y-3 text-sm">
      <Intro>{t('library.machines.formIntro')}</Intro>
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

// What bans on this machine: its firewall programs and its banaction, set here (admins, as its route)
export function MachineFirewall({ hostId }: Readonly<{ hostId: number }>) {
  const { t } = useTranslation();
  const canWrite = useCanChangeFail2ban('admin');
  const name = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId)?.name ?? `#${hostId}`;
  const [editing, setEditing] = useState(false);
  const machines = useQuery({
    queryKey: machinesKey,
    queryFn: () => api.get<{ machines: MachineEntry[] }>('/config/machines'),
  });
  const machine = machines.data?.machines.find((m) => m.hostId === hostId);
  const profile = machine?.profile;
  return (
    <Card title={t('library.machines.title')}>
      <div className="space-y-3">
        <Intro>{t('library.machines.intro')}</Intro>
        <QueryStatus query={machines} />
        {machine?.error && <Notice>{machine.error}</Notice>}
        {machine && profile && (
          <>
            <dl className="space-y-2">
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
            {canWrite && (
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                {t('library.machines.edit')}
              </Button>
            )}
            <Modal open={editing} title={t('library.machines.formTitle', { name })} onClose={() => setEditing(false)}>
              <HostActionsForm machine={machine} onClose={() => setEditing(false)} />
            </Modal>
          </>
        )}
      </div>
    </Card>
  );
}
