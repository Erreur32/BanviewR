import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostRow } from '../../shared/hosts.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { SettingFields, SettingsCard } from '../components/settings.tsx';
import { Badge, Button, ErrorText, Intro, Modal, PageTitle, Tabs, TextField } from '../components/ui.tsx';
import { conflictText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import { AgentDialog, type AgentHost } from './AgentSetup.tsx';
import { DetectionCard, EmbeddedCard, useEmbedded } from './EmbeddedCard.tsx';
import { InstanceCard } from './InstanceCard.tsx';

function InstanceForm({ host, onDone }: { host: HostRow | null; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState(host?.name ?? '');
  const [socketPath, setSocketPath] = useState(host?.socketPath ?? '');
  const [dbPath, setDbPath] = useState(host?.dbPath ?? '');
  const [confPath, setConfPath] = useState(host?.confPath ?? '/etc/fail2ban');

  const paths = [
    { label: 'instances.socketPath', hint: 'instances.socketHint', value: socketPath, set: setSocketPath },
    { label: 'instances.dbPath', hint: 'instances.dbHint', value: dbPath, set: setDbPath },
    { label: 'instances.confPath', hint: 'instances.confHint', value: confPath, set: setConfPath },
  ];

  // An agent knows its own paths, only its name changes here
  const isAgent = host?.mode === 'agent';
  const save = useMutation({
    mutationFn: () => {
      const body = isAgent ? { name } : { name, socketPath, dbPath, confPath };
      return host ? api.patch(`/hosts/${host.id}`, body) : api.post('/hosts', body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
      notify('success', t('instances.saved', { name }));
      onDone();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <ErrorText>{save.error && conflictText(t, save.error, 'instances.conflict')}</ErrorText>
      <SettingsCard>
        <SettingFields>
          <TextField
            label={t('instances.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="max-w-72"
            maxLength={64}
            required
          />
          {!isAgent &&
            paths.map((path) => (
              <TextField
                key={path.label}
                label={t(path.label)}
                hint={t(path.hint)}
                value={path.value}
                onChange={(e) => path.set(e.target.value)}
                className="font-mono"
                maxLength={512}
                pattern="/.+"
                title={t(path.hint)}
                required
              />
            ))}
        </SettingFields>
      </SettingsCard>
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

// An agent on its way: code given but not used yet, offline, or older than this server (updating)
const agentWaiting = (h: HostRow) =>
  h.agent !== null && !h.agent.revoked && (!h.agent.enrolled || !h.agent.online || h.agent.outdated);

export function InstancesPage() {
  const { t } = useTranslation();
  const isAdmin = useCurrentUser().role === 'admin';
  // Kept up to date without F5: every 5 s while an agent is on its way, every 30 s otherwise
  // (each fetch asks every instance, so not faster); paused while the tab is hidden
  const hosts = useQuery({
    ...hostsQuery,
    refetchInterval: (query) => (query.state.data?.hosts.some(agentWaiting) ? 5_000 : 30_000),
  });
  // The instance being changed, 'new' for a new one, null when the window is closed
  const [editing, setEditing] = useState<HostRow | 'new' | null>(null);
  // The add-agent window: 'new', or the instance whose agent is replaced
  const [agentFor, setAgentFor] = useState<AgentHost | 'new' | null>(null);
  const edited = editing === 'new' ? null : editing;
  const [tab, setTab] = useState<'machines' | 'local'>('machines');
  // A trial to confirm within minutes must show from the other tab too
  const trial = useEmbedded(isAdmin).data?.embedded.trialUntil;

  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle icon="instances">{t('instances.title')}</PageTitle>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <>
              <Button onClick={() => setEditing('new')}>{t('instances.newButton')}</Button>
              <Button variant="secondary" onClick={() => setAgentFor('new')}>
                {t('instances.agentButton')}
              </Button>
            </>
          )}
          <Button variant="secondary" onClick={() => hosts.refetch()} disabled={hosts.isFetching}>
            {t('common.refresh')}
          </Button>
        </div>
      </div>
      <Intro lead>{t('instances.intro')}</Intro>
      <Tabs
        label={t('instances.title')}
        tabs={[
          { id: 'machines', label: t('instances.tabs.machines') },
          {
            id: 'local',
            label: t('instances.tabs.local'),
            extra: trial && (
              <span className="ml-1.5">
                <Badge tone="warn">{t('instances.tabs.trial')}</Badge>
              </span>
            ),
          },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'machines' && <QueryStatus query={hosts} />}
      {tab === 'machines' && hosts.data && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,30rem),1fr))] gap-4">
          {hosts.data.hosts.map((host) => (
            <InstanceCard
              key={host.id}
              host={host}
              isAdmin={isAdmin}
              onEdit={() => setEditing(host)}
              onDeleted={() => setEditing((current) => (current !== 'new' && current?.id === host.id ? null : current))}
              onReplace={setAgentFor}
            />
          ))}
        </div>
      )}
      {tab === 'local' && (
        <div className="space-y-5">
          <DetectionCard />
          {isAdmin && <EmbeddedCard />}
        </div>
      )}
      {isAdmin && (
        <>
          <Modal
            size="lg"
            open={editing !== null}
            title={edited ? t('instances.editTitle', { name: edited.name }) : t('instances.createTitle')}
            onClose={() => setEditing(null)}
          >
            {/* key resets the fields when switching between create and edit */}
            <InstanceForm key={edited?.id ?? 'new'} host={edited} onDone={() => setEditing(null)} />
          </Modal>
          <AgentDialog
            open={agentFor !== null}
            replace={agentFor === 'new' ? null : agentFor}
            onClose={() => setAgentFor(null)}
          />
        </>
      )}
    </div>
  );
}
