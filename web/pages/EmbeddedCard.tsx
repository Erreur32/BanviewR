import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EmbeddedStatus } from '../../shared/hosts.ts';
import { api } from '../api.ts';
import { healthQuery, useFormatDateTime } from '../auth.ts';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { SettingRow, SettingsCard } from '../components/settings.tsx';
import { Badge, Button, CheckboxField, ConfirmButton, Modal, Notice } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

export function DetectionCard() {
  const { t } = useTranslation();
  const health = useQuery(healthQuery);
  const detection = health.data?.fail2ban;
  if (!detection) return null;
  return (
    <SettingsCard title={t('instances.detectionTitle')}>
      <SettingRow
        label={
          <Badge tone={detection.mode === 'external' ? 'ok' : 'neutral'}>{t(`instances.mode.${detection.mode}`)}</Badge>
        }
        hint={t(`instances.reason.${detection.reason}`)}
      >
        {null}
      </SettingRow>
    </SettingsCard>
  );
}

// Admins only: the routes refuse everyone else
type EmbeddedResult = { embedded: EmbeddedStatus; callerIp: string };

// Where the bans land, what is never banned, the trial and the way back: read before the firewall changes
function EmbeddedStart({
  status,
  callerIp,
  onStart,
  onClose,
}: Readonly<{ status: EmbeddedStatus; callerIp: string; onStart: () => void; onClose: () => void }>) {
  const { t } = useTranslation();
  const [understood, setUnderstood] = useState(false);
  const k = 'instances.embedded.warn';
  return (
    <div className="space-y-4">
      {!status.hostNetwork && <Notice tone="danger">{t(`${k}.noHostNetwork`)}</Notice>}
      <ul className="list-disc space-y-2 pl-5 text-sm">
        <li>{t(`${k}.machine.${status.machine.kind}`, { name: status.machine.name ?? '?' })}</li>
        <li>{t(`${k}.ignored`, { ip: callerIp })}</li>
        <li>{t(`${k}.trial`)}</li>
        <li>
          {t(`${k}.rescue`)} <code className="font-mono text-xs">docker stop banviewr</code>
        </li>
      </ul>
      <CheckboxField
        label={t(`${k}.understood`)}
        checked={understood}
        onChange={(e) => setUnderstood(e.target.checked)}
      />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button disabled={!understood} onClick={onStart}>
          {t(`${k}.start`)}
        </Button>
      </div>
    </div>
  );
}

export function useEmbedded(enabled: boolean) {
  return useQuery({
    queryKey: ['embedded'],
    queryFn: () => api.get<EmbeddedResult>('/embedded'),
    enabled,
    // A trial stops on its own: show it when it does
    refetchInterval: (q) => (q.state.data?.embedded.trialUntil ? 10_000 : false),
  });
}

export function EmbeddedCard() {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const query = useEmbedded(true);
  const change = useMutation({
    mutationFn: (action: 'start' | 'stop' | 'confirm') => api.post<EmbeddedResult>(`/embedded/${action}`),
    onSuccess: (data, action) => {
      queryClient.setQueryData(['embedded'], data);
      queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
      notify('success', t(`instances.embedded.${action}Done`));
    },
    onError: (err: Error) => {
      queryClient.invalidateQueries({ queryKey: ['embedded'] });
      notify('error', errorText(t, err));
    },
  });
  const embedded = query.data?.embedded;

  // A host fail2ban is used: nothing to start here, the card only says so
  const notNeeded = embedded?.blockedBy === 'HOST_FAIL2BAN' && !embedded.running;
  let state = <Badge>{t('instances.embedded.stopped')}</Badge>;
  if (embedded?.running) state = <Badge tone="ok">{t('instances.embedded.running', { pid: embedded.pid })}</Badge>;
  if (notNeeded) state = <Badge>{t('instances.embedded.notNeeded')}</Badge>;

  return (
    <SettingsCard title={t('instances.embedded.title')}>
      {!embedded && (
        <div className="px-5 py-4">
          <QueryStatus query={query} />
        </div>
      )}
      {embedded && (
        <SettingRow
          label={state}
          hint={
            embedded.blockedBy ? (
              t(`instances.embedded.blocked.${embedded.blockedBy}`)
            ) : (
              <>
                {t('instances.embedded.intro')} <span className="font-mono">{embedded.confDir}/jail.d/</span>
              </>
            )
          }
        >
          {embedded.running && (
            <ConfirmButton
              confirmLabel={t('common.confirm')}
              onConfirm={() => change.mutate('stop')}
              disabled={change.isPending}
            >
              {t('instances.embedded.stop')}
            </ConfirmButton>
          )}
          {!embedded.running && !notNeeded && (
            <Button onClick={() => setAsking(true)} disabled={change.isPending || !!embedded.blockedBy}>
              {t('instances.embedded.start')}
            </Button>
          )}
        </SettingRow>
      )}
      {embedded && query.data && !notNeeded && (
        <div className="space-y-3 px-5 py-4 text-muted text-xs">
          {embedded.trialUntil && (
            <Notice>
              <p className="mb-2">
                {t('instances.embedded.trialRunning', { time: formatDateTime(embedded.trialUntil) })}
              </p>
              <Button size="sm" onClick={() => change.mutate('confirm')} disabled={change.isPending}>
                {t('instances.embedded.confirm')}
              </Button>
            </Notice>
          )}
          {!embedded.hostNetwork && <Notice tone="danger">{t('instances.embedded.warn.noHostNetwork')}</Notice>}
          {embedded.stopReason && (
            <Notice tone="danger">
              {t(`instances.embedded.stopReason.${embedded.stopReason}`)}
              {embedded.lastError && <span className="block font-mono text-xs">{embedded.lastError}</span>}
            </Notice>
          )}
          <p>{t(`instances.embedded.warn.machine.${embedded.machine.kind}`, { name: embedded.machine.name ?? '?' })}</p>
          {embedded.trustedIp && <p>{t('instances.embedded.trustedIp', { ip: embedded.trustedIp })}</p>}
          {embedded.firewall && (
            <p>
              {t('instances.embedded.firewall', { backend: embedded.firewall.backend })}{' '}
              {t(embedded.firewall.dockerUser ? 'instances.embedded.dockerUser' : 'instances.embedded.noDockerUser')}
            </p>
          )}
          <Modal open={asking} size="lg" title={t('instances.embedded.warn.title')} onClose={() => setAsking(false)}>
            <EmbeddedStart
              status={embedded}
              callerIp={query.data.callerIp}
              onClose={() => setAsking(false)}
              onStart={() => {
                setAsking(false);
                change.mutate('start');
              }}
            />
          </Modal>
        </div>
      )}
    </SettingsCard>
  );
}
