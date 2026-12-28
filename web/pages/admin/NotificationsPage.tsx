import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MQTT_DEFAULTS,
  type MqttOptions,
  mqttUrl,
  type WebhookKind,
  type WebhookRow,
} from '../../../shared/notifications.ts';
import { api } from '../../api.ts';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { SettingFields, SettingsCard, SwitchRow } from '../../components/settings.tsx';
import { Button, ErrorText, Intro, Modal, Notice, PageTitle, TextField } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { type MqttBroker, MqttBrokerFields, MqttOptionsFields, MqttTlsRow, NEW_BROKER } from './MqttFields.tsx';
import { WebhookCard, webhooksKey } from './WebhookCard.tsx';
import { type Filters, FiltersFields, NO_FILTERS, SecretView, useTimeZone } from './WebhookFilters.tsx';
import { KindPicker } from './WebhookKind.tsx';

function CreateForm({ onDone, onSecret }: Readonly<{ onDone: () => void; onSecret: (secret: string) => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<WebhookKind>('generic');
  const [target, setTarget] = useState('');
  const [chatId, setChatId] = useState('');
  const [onBans, setOnBans] = useState(true);
  const [onActions, setOnActions] = useState(false);
  const [onProblems, setOnProblems] = useState(true);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [signed, setSigned] = useState(false);
  const [broker, setBroker] = useState<MqttBroker>(NEW_BROKER);
  const [mqtt, setMqtt] = useState<MqttOptions>(MQTT_DEFAULTS);
  const timezone = useTimeZone();
  const isMqtt = kind === 'mqtt';

  const body = () => ({
    name,
    kind,
    target: isMqtt ? mqttUrl({ ...broker, port: Number(broker.port) }) : target,
    chatId: kind === 'telegram' ? chatId : null,
    mqtt: isMqtt ? mqtt : null,
    onBans,
    onActions,
    onProblems,
    ...filters,
    timezone,
    signed: kind === 'generic' && signed,
  });
  // The settings as typed, tried before saving
  const test = useMutation({
    mutationFn: () => api.post('/webhooks/test', body()),
    onSuccess: () => notify('success', t('notifications.draftTestSent')),
    onError: (err) => notify('error', errorText(t, err)),
  });
  const create = useMutation({
    mutationFn: () => api.post<{ secret: string | null }>('/webhooks', body()),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: webhooksKey });
      notify('success', t('notifications.created', { name }));
      onDone();
      if (res.secret) onSecret(res.secret);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <KindPicker value={kind} onChange={setKind} />
      <div className="grid items-start gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        <div className="space-y-5">
          <SettingsCard title={t('notifications.destination')}>
            <SettingFields>
              <TextField
                label={t('notifications.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              {isMqtt ? (
                <MqttBrokerFields value={broker} onChange={setBroker} />
              ) : (
                <TextField
                  label={t(kind === 'telegram' ? 'notifications.botToken' : 'notifications.url')}
                  hint={t(`notifications.targetHint.${kind}`)}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  type={kind === 'telegram' ? 'password' : 'url'}
                  autoComplete="off"
                  required
                />
              )}
              {kind === 'telegram' && (
                <TextField
                  label={t('notifications.chatId')}
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  className="max-w-56 font-mono"
                  required
                />
              )}
            </SettingFields>
            {isMqtt && <MqttTlsRow value={broker} onChange={setBroker} />}
          </SettingsCard>
          {isMqtt && <MqttOptionsFields value={mqtt} onChange={setMqtt} tls={broker.tls} />}
          {kind === 'generic' && (
            <SettingsCard title={t('notifications.signing.title')}>
              <SwitchRow
                label={t('notifications.signing.sign')}
                hint={t('notifications.signing.hint')}
                checked={signed}
                onChange={setSigned}
              />
            </SettingsCard>
          )}
        </div>
        <div className="grid items-start gap-5 2xl:col-span-2 2xl:grid-cols-2">
          <SettingsCard title={t('notifications.events')}>
            <SwitchRow
              label={t('notifications.onBans')}
              hint={t('notifications.onBansHint')}
              checked={onBans}
              onChange={setOnBans}
            />
            <SwitchRow
              label={t('notifications.short.actions')}
              hint={t('notifications.onActions')}
              checked={onActions}
              onChange={setOnActions}
            />
            <SwitchRow
              label={t('notifications.short.problems')}
              hint={t('notifications.onProblems')}
              checked={onProblems}
              onChange={setOnProblems}
            />
          </SettingsCard>
          <FiltersFields value={filters} onChange={setFilters} />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={test.isPending || !name}
          onClick={(e) => {
            // The browser's own checks first (required fields, port range)
            if (e.currentTarget.form?.reportValidity()) test.mutate();
          }}
        >
          {test.isPending ? t('notifications.testing') : t('notifications.testDraft')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t('notifications.create')}
        </Button>
      </div>
    </form>
  );
}

export function NotificationsPage() {
  const { t } = useTranslation();
  const list = useQuery({
    queryKey: webhooksKey,
    queryFn: () => api.get<{ webhooks: WebhookRow[] }>('/webhooks'),
  });
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);

  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle icon="notifications">{t('notifications.title')}</PageTitle>
        <Button onClick={() => setCreating(true)}>{t('notifications.addButton')}</Button>
      </div>
      <Intro lead>{t('notifications.intro')}</Intro>
      <Notice tone="accent" dismiss="notifications.privacy">
        {t('notifications.privacy')}
      </Notice>
      <QueryStatus query={list} />
      {list.data &&
        (list.data.webhooks.length === 0 ? (
          <p className="text-sm text-muted">{t('notifications.empty')}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,27rem),1fr))] gap-4">
            {list.data.webhooks.map((w) => (
              <WebhookCard key={w.id} webhook={w} />
            ))}
          </div>
        ))}
      <Modal open={creating} title={t('notifications.createTitle')} size="full" onClose={() => setCreating(false)}>
        {creating && <CreateForm onDone={() => setCreating(false)} onSecret={setSecret} />}
      </Modal>
      <Modal open={secret !== null} title={t('notifications.signing.title')} onClose={() => setSecret(null)}>
        {secret && <SecretView secret={secret} onDone={() => setSecret(null)} />}
      </Modal>
    </div>
  );
}
