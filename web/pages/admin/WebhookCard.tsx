import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MqttOptions, WebhookRow } from '../../../shared/notifications.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import { ChipToggle, Switch } from '../../components/fields.tsx';
import { SettingRow, SettingsCard } from '../../components/settings.tsx';
import { Badge, Button, ConfirmButton, Modal, Notice } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { MqttOptionsFields } from './MqttFields.tsx';
import { type Filters, FiltersFields, filtersSummary, SecretView, useTimeZone } from './WebhookFilters.tsx';
import { KindIcon } from './WebhookKind.tsx';

export const webhooksKey = ['webhooks'];

type Change = Partial<
  Pick<WebhookRow, 'enabled' | 'onBans' | 'onActions' | 'onProblems' | 'jails' | 'activeFrom' | 'activeTo'>
> & { timezone?: string; signed?: false; mqtt?: MqttOptions };

const savedMessage = (enabled: boolean | undefined) => {
  if (enabled === undefined) return 'notifications.updated';
  return enabled ? 'notifications.enabled' : 'notifications.disabledToast';
};

function LastSend({ webhook }: Readonly<{ webhook: WebhookRow }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  if (webhook.lastError === null) return <Badge>{t('notifications.neverSent')}</Badge>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={webhook.lastError ? 'danger' : 'ok'}>
        {t(webhook.lastError ? 'notifications.sentFailed' : 'notifications.sentOk')}
      </Badge>
      <span className="text-muted">{formatDate(webhook.lastSentAt)}</span>
    </span>
  );
}

// A second column of settings: MQTT delivery or signature
const hasMore = (webhook: WebhookRow) => webhook.kind === 'mqtt' || webhook.kind === 'generic';

// Which jails, which hours, MQTT delivery and signature: saved together, the signature at once
function SettingsForm({
  webhook,
  saving,
  onSave,
  onSecret,
  onClose,
}: Readonly<{
  webhook: WebhookRow;
  saving: boolean;
  onSave: (change: Change) => void;
  onSecret: (secret: string) => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const timezone = useTimeZone();
  const [filters, setFilters] = useState<Filters>({
    jails: webhook.jails,
    activeFrom: webhook.activeFrom,
    activeTo: webhook.activeTo,
  });
  const [mqtt, setMqtt] = useState(webhook.mqtt);
  const renew = useMutation({
    mutationFn: () => api.post<{ secret: string }>(`/webhooks/${webhook.id}/secret`),
    onSuccess: (res) => {
      onSecret(res.secret);
      queryClient.invalidateQueries({ queryKey: webhooksKey });
    },
    onError: (err) => notify('error', errorText(t, err)),
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...filters, timezone, ...(mqtt ? { mqtt } : {}) });
      }}
    >
      <div className={`grid items-start gap-5 ${hasMore(webhook) ? 'lg:grid-cols-2' : ''}`}>
        <FiltersFields value={filters} onChange={setFilters} />
        {mqtt && <MqttOptionsFields value={mqtt} onChange={setMqtt} tls={webhook.destination.startsWith('mqtts:')} />}
        {webhook.kind === 'generic' && (
          <SettingsCard title={t('notifications.signing.title')}>
            <SettingRow label={t('notifications.signing.sign')} hint={t('notifications.signing.hint')} stacked>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={renew.isPending} onClick={() => renew.mutate()}>
                  {t(webhook.signed ? 'notifications.signing.renew' : 'notifications.enable')}
                </Button>
                {webhook.signed && (
                  <ConfirmButton confirmLabel={t('common.confirm')} onConfirm={() => onSave({ signed: false })}>
                    {t('notifications.signing.stop')}
                  </ConfirmButton>
                )}
              </div>
            </SettingRow>
          </SettingsCard>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

// One destination: where it goes, what it is told, how the last message went
export function WebhookCard({ webhook }: Readonly<{ webhook: WebhookRow }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: webhooksKey });
  const onError = (err: Error) => {
    notify('error', errorText(t, err));
    refresh();
  };
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const patch = useMutation({
    mutationFn: (change: Change) => api.patch(`/webhooks/${webhook.id}`, change),
    onSuccess: (_done, change) => {
      notify('success', t(savedMessage(change.enabled), { name: webhook.name }));
      setEditing(false);
      refresh();
    },
    onError,
  });
  const test = useMutation({
    mutationFn: () => api.post(`/webhooks/${webhook.id}/test`),
    onSuccess: () => {
      notify('success', t('notifications.testSent', { name: webhook.name }));
      refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/webhooks/${webhook.id}`),
    onSuccess: () => {
      notify('success', t('notifications.deleted', { name: webhook.name }));
      refresh();
    },
    onError,
  });

  return (
    <section className="flex flex-col divide-y divide-border rounded-xl border border-border bg-bg1">
      <div className="flex items-center gap-4 px-5 py-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-bg0">
          <KindIcon kind={webhook.kind} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-x-2 font-semibold">
            <span className="truncate">{webhook.name}</span>
            <span className="font-normal text-muted text-xs">{t(`notifications.kinds.${webhook.kind}`)}</span>
            {!webhook.enabled && <Badge>{t('notifications.disabled')}</Badge>}
          </h2>
          <p className="truncate font-mono text-muted text-xs" title={webhook.destination}>
            {webhook.destination}
          </p>
        </div>
        <Switch
          checked={webhook.enabled}
          disabled={patch.isPending}
          onChange={(e) => patch.mutate({ enabled: e.target.checked })}
          aria-label={t('notifications.switch', { name: webhook.name })}
          title={t(webhook.enabled ? 'notifications.disable' : 'notifications.enable')}
        />
      </div>
      <dl className="flex-1 space-y-3 px-5 py-4 text-sm [&_dt]:mb-1 [&_dt]:text-muted [&_dt]:text-xs">
        <div>
          <dt>{t('notifications.events')}</dt>
          <dd className="flex flex-wrap gap-2">
            <ChipToggle
              label={t('notifications.onBans')}
              checked={webhook.onBans}
              disabled={patch.isPending}
              onChange={(e) => patch.mutate({ onBans: e.target.checked })}
            />
            <ChipToggle
              label={t('notifications.short.actions')}
              title={t('notifications.onActions')}
              checked={webhook.onActions}
              disabled={patch.isPending}
              onChange={(e) => patch.mutate({ onActions: e.target.checked })}
            />
            <ChipToggle
              label={t('notifications.short.problems')}
              title={t('notifications.onProblems')}
              checked={webhook.onProblems}
              disabled={patch.isPending}
              onChange={(e) => patch.mutate({ onProblems: e.target.checked })}
            />
          </dd>
        </div>
        <div>
          <dt>{t('notifications.when')}</dt>
          <dd className="break-words">{filtersSummary(t, webhook)}</dd>
        </div>
        <div>
          <dt>{t('notifications.lastSend')}</dt>
          <dd className="text-xs">
            <LastSend webhook={webhook} />
          </dd>
        </div>
        {webhook.lastError && <Notice tone="danger">{webhook.lastError}</Notice>}
      </dl>
      <div className="flex flex-wrap justify-end gap-2 px-5 py-3">
        <ConfirmButton
          size="sm"
          className="mr-auto"
          confirmLabel={t('common.confirm')}
          disabled={remove.isPending}
          onConfirm={() => remove.mutate()}
        >
          {t('common.delete')}
        </ConfirmButton>
        <Button size="sm" variant="secondary" onClick={() => test.mutate()} disabled={test.isPending}>
          {t(test.isPending ? 'notifications.testing' : 'notifications.test')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
          {t('notifications.filters.edit')}
        </Button>
      </div>
      <Modal
        open={editing}
        size={hasMore(webhook) ? 'full' : 'xl'}
        title={t('notifications.filters.title', { name: webhook.name })}
        onClose={() => setEditing(false)}
      >
        <SettingsForm
          webhook={webhook}
          saving={patch.isPending}
          onSave={patch.mutate}
          onSecret={setSecret}
          onClose={() => setEditing(false)}
        />
      </Modal>
      <Modal open={secret !== null} title={t('notifications.signing.title')} onClose={() => setSecret(null)}>
        {secret && <SecretView secret={secret} onDone={() => setSecret(null)} />}
      </Modal>
    </section>
  );
}
