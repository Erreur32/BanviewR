import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentInfo, HostRow } from '../../shared/hosts.ts';
import { agentUpdateCommand } from '../agentSetup.ts';
import { api } from '../api.ts';
import { healthQuery, useFormatDateTime } from '../auth.ts';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { useHost } from '../components/HostSwitch.tsx';
import { useHostLook } from '../components/HostTag.tsx';
import { NavIcon } from '../components/NavIcon.tsx';
import { SwitchRow } from '../components/settings.tsx';
import { Badge, Button, ConfirmButton, Notice } from '../components/ui.tsx';
import { conflictText, errorText } from '../errors.ts';
import { hostsQuery, placeOf } from '../hosts.ts';
import { pagePath } from '../linkSearch.ts';
import { notify } from '../stores/notificationStore.ts';
import { type AgentHost, isAgentHost, rightsSummary } from './AgentSetup.tsx';
import { DiagnosticsModal } from './Diagnostics.tsx';

function StatusBadge({ host }: Readonly<{ host: HostRow }>) {
  const { t } = useTranslation();
  const { reachable, version, error } = host.status;
  if (reachable) return <Badge tone="ok">{t('instances.reachable', { version })}</Badge>;
  // A code made since then: waiting for the agent again
  if (host.agent?.revoked && !host.agent.codeExpiresAt)
    return <Badge tone="neutral">{t('instances.agent.revoked')}</Badge>;
  if (host.agent && !host.agent.enrolled) return <Badge tone="neutral">{t('instances.agent.pending')}</Badge>;
  // Without a socket the database is still read: not an error to colour red
  return (
    <Badge tone={error === 'NO_SOCKET' ? 'neutral' : 'danger'}>{t(`instances.error.${error ?? 'UNREACHABLE'}`)}</Badge>
  );
}

// Its label in a fixed column: values start at the same place on every card
function Fact({ label, mono = false, children }: Readonly<{ label: string; mono?: boolean; children: ReactNode }>) {
  return (
    <div className="grid grid-cols-[9rem_1fr] items-baseline gap-x-3 text-sm">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className={`min-w-0 break-words ${mono ? 'break-all font-mono text-xs' : ''}`}>{children}</dd>
    </div>
  );
}

function Paths({ host }: Readonly<{ host: HostRow }>) {
  const { t } = useTranslation();
  return (
    <dl className="space-y-2">
      <Fact mono label={t('instances.socketPath')}>
        {host.socketPath}
      </Fact>
      <Fact mono label={t('instances.dbPath')}>
        {host.dbPath}
      </Fact>
      <Fact mono label={t('instances.confPath')}>
        {host.confPath}
      </Fact>
    </dl>
  );
}

// Behind this server's version: the command to run there only when the central cannot update it itself
function Outdated({ agent }: Readonly<{ agent: AgentInfo }>) {
  const { t } = useTranslation();
  const version = useQuery(healthQuery).data?.version ?? '';
  if (!version) return null;
  if (agent.autoUpdate.allowed) return <Notice>{t('instances.agent.behind', { version })}</Notice>;
  return (
    <div className="space-y-2">
      <Notice>{t('instances.agent.outdated', { version })}</Notice>
      <CodeBlock label={t('instances.agent.command')} code={agentUpdateCommand(agent.runtime, version)} wrap />
      {agent.runtime === 'binary' && <p className="text-muted text-xs">{t('instances.agent.autoUpdate.hint')}</p>}
    </div>
  );
}

// How the agent runs, what it lets this server do, and what is left to do there
function AgentFacts({ agent, name }: Readonly<{ agent: AgentInfo; name: string }>) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const codeUntil = agent.codeExpiresAt && (
    <Notice tone="accent">{t('instances.agent.codeUntil', { time: formatDateTime(agent.codeExpiresAt) })}</Notice>
  );
  if (!agent.enrolled) {
    return (
      <>
        <p className="text-muted text-sm">
          {t(agent.revoked ? 'instances.agent.revokedNote' : 'instances.agent.notYet', { name })}
        </p>
        {codeUntil}
      </>
    );
  }
  return (
    <>
      <dl className="space-y-2">
        {agent.runtime && (
          <Fact label={t('instances.agent.runs')}>{t(`instances.agent.runtime.${agent.runtime}`)}</Fact>
        )}
        <Fact label={t('instances.agent.allowed')}>
          {rightsSummary(t, agent.lastRights, agent.runtime === 'container' ? 'docker' : 'binary')}
        </Fact>
        {!agent.online && (
          <Fact label={t('instances.agent.short.offline')}>
            <span className="text-warn">
              {t('instances.agent.lastSeen', { time: formatDateTime(agent.lastSeenAt) })}
            </span>
          </Fact>
        )}
      </dl>
      {codeUntil}
      {agent.outdated && <Outdated agent={agent} />}
    </>
  );
}

// Permission on its machine, last check, last update, last failure
function AutoUpdateState({ state }: Readonly<{ state: AgentInfo['autoUpdate'] }>) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const { enabled, allowed, checkedAt, updatedAt, updatedTo, error } = state;
  return (
    <>
      {!allowed && (
        <span className={`block ${enabled ? 'text-warn' : ''}`}>
          {t(`instances.agent.autoUpdate.${enabled ? 'notAllowed' : 'offThere'}`)}
        </span>
      )}
      {updatedAt && updatedTo && (
        <span className="block">
          {t('instances.agent.autoUpdate.done', { version: updatedTo, time: formatDateTime(updatedAt) })}
        </span>
      )}
      {enabled && allowed && checkedAt && (
        <span className="block">{t('instances.agent.autoUpdate.checked', { time: formatDateTime(checkedAt) })}</span>
      )}
      {error && <span className="block text-danger">{t('instances.agent.autoUpdate.failed', { error })}</span>}
    </>
  );
}

// What "Update now" can do on this agent, as the key of its tooltip
function updateNowState(agent: AgentHost['agent']) {
  if (!agent.online) return 'nowOffline';
  if (!agent.autoUpdate.allowed) return 'nowNotAllowed';
  return agent.outdated ? 'now' : 'nowUpToDate';
}

// One machine: is it reached, how, and what can be done with it
export function InstanceCard({
  host,
  isAdmin,
  onEdit,
  onDeleted,
  onReplace,
}: Readonly<{
  host: HostRow;
  isAdmin: boolean;
  onEdit: () => void;
  onDeleted: () => void;
  onReplace: (host: AgentHost) => void;
}>) {
  const { t } = useTranslation();
  const { color } = useHostLook()(host.id);
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
  const autoUpdate = useMutation({
    mutationFn: (enabled: boolean) => api.put(`/agents/${host.id}/auto-update`, { enabled }),
    onSuccess: refresh,
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const updateNow = useMutation({
    mutationFn: () => api.post<{ version: string }>(`/agents/${host.id}/update`),
    onSuccess: (res) => {
      notify('success', t('instances.agent.autoUpdate.started', { name: host.name, version: res.version }));
      // The agent restarts on its new version within a minute or two
      setTimeout(refresh, 60_000);
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  // Its secret stops working, the instance, history and lists stay: a new code brings it back
  const revoke = useMutation({
    mutationFn: () => api.post(`/agents/${host.id}/revoke`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
      notify('success', t('instances.agent.revokedDone', { name: host.name }));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const { choose } = useHost();
  // The app opens on the main instance: this browser switches to it at once
  const makePrimary = useMutation({
    mutationFn: () => api.put(`/hosts/${host.id}/primary`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
      choose(host.id);
      notify('success', t('instances.primarySet', { name: host.name }));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const [diagnosing, setDiagnosing] = useState(false);
  // Opened from a warning of the dashboard: its jails come first
  const navigate = useNavigate();
  const linked = useSearch({ strict: false }).check === host.id && isAdmin;
  const closeDiagnostics = () => {
    setDiagnosing(false);
    if (linked) navigate({ to: pagePath('/instances'), search: {}, replace: true });
  };
  const remove = useMutation({
    mutationFn: () => api.delete(`/hosts/${host.id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
      notify('success', t('instances.deleted', { name: host.name }));
      onDeleted();
    },
    onError: (err: Error) => notify('error', conflictText(t, err, 'instances.lastInstance')),
  });

  const { agent } = host;
  return (
    <section className="flex flex-col divide-y divide-border rounded-md border border-border bg-bg1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
        <span
          className="grid size-11 shrink-0 place-items-center rounded-xl"
          style={{ color, background: `color-mix(in srgb, ${color} 18%, transparent)` }}
        >
          <NavIcon name="instances" size={22} />
        </span>
        <div className="min-w-40 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold">
            {host.name}
            {host.primary && (
              <span title={t('instances.primaryHint')}>
                <Badge tone="ok">{t('instances.primary')}</Badge>
              </span>
            )}
          </h2>
          <p className="text-muted text-xs">
            {agent?.version
              ? t('instances.agent.short.version', { version: agent.version })
              : t(`instances.place.${placeOf(host)}`)}
          </p>
        </div>
        <StatusBadge host={host} />
      </div>
      <div className="flex-1 space-y-3 px-5 py-4">
        {agent ? <AgentFacts agent={agent} name={host.name} /> : <Paths host={host} />}
      </div>
      {isAdmin && agent?.runtime === 'binary' && (
        <SwitchRow
          label={t('instances.agent.rights.autoUpdate')}
          hint={<AutoUpdateState state={agent.autoUpdate} />}
          checked={agent.autoUpdate.enabled}
          disabled={autoUpdate.isPending}
          onChange={(on) => autoUpdate.mutate(on)}
        />
      )}
      {isAdmin && (
        <div className="flex flex-wrap gap-2 px-5 py-3">
          <Button size="sm" variant="secondary" onClick={() => setDiagnosing(true)}>
            {t('diagnostics.button')}
          </Button>
          <Button size="sm" variant="secondary" onClick={onEdit}>
            {t('instances.edit')}
          </Button>
          {!host.primary && (
            <Button
              size="sm"
              variant="secondary"
              title={t('instances.primaryHint')}
              onClick={() => makePrimary.mutate()}
              disabled={makePrimary.isPending}
            >
              {t('instances.makePrimary')}
            </Button>
          )}
          {isAgentHost(host) && (
            <>
              {host.agent.runtime === 'binary' && host.agent.outdated && (
                <Button
                  size="sm"
                  title={t(`instances.agent.autoUpdate.${updateNowState(host.agent)}`)}
                  onClick={() => updateNow.mutate()}
                  disabled={updateNowState(host.agent) !== 'now' || updateNow.isPending}
                >
                  {t('instances.agent.autoUpdate.now')}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => onReplace(host)}>
                {t(host.agent.runtime === 'container' ? 'instances.agent.toBinary' : 'instances.agent.newCode')}
              </Button>
            </>
          )}
          <span className="ml-auto flex flex-wrap gap-2">
            {agent && (agent.enrolled || agent.codeExpiresAt) && (
              <ConfirmButton
                size="sm"
                confirmLabel={t('instances.agent.revokeConfirm')}
                onConfirm={() => revoke.mutate()}
                disabled={revoke.isPending}
              >
                {t('instances.agent.revoke')}
              </ConfirmButton>
            )}
            <ConfirmButton
              size="sm"
              confirmLabel={t('common.confirm')}
              onConfirm={() => remove.mutate()}
              disabled={remove.isPending}
            >
              {t('common.delete')}
            </ConfirmButton>
          </span>
        </div>
      )}
      {(diagnosing || linked) && (
        <DiagnosticsModal hostId={host.id} name={host.name} jailsFirst={linked} onClose={closeDiagnostics} />
      )}
    </section>
  );
}
