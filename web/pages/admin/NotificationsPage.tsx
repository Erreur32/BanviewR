import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MQTT_DEFAULTS,
  type MqttOptions,
  mqttUrl,
  type WebhookKind,
  type WebhookRow,
} from '../../../shared/notifications.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Intro,
  Modal,
  Notice,
  PageTitle,
  Table,
  TextField,
} from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { type MqttBroker, MqttBrokerFields, MqttOptionsFields, NEW_BROKER } from './MqttFields.tsx';
import { type Filters, FiltersFields, filtersSummary, NO_FILTERS, SecretView, useTimeZone } from './WebhookFilters.tsx';

const KINDS: WebhookKind[] = ['generic', 'discord', 'telegram', 'mqtt'];
const webhooksKey = ['webhooks'];

// Hand-drawn 24 px line icons (no icon library, no brand asset), tinted per kind
const KIND_ICONS: Record<WebhookKind, { color: string; paths: ReactNode }> = {
  generic: {
    color: 'var(--color-accent)',
    paths: (
      <path d="M8 4c-2 0-3 1-3 3v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2-1 3-3 3" />
    ),
  },
  discord: {
    color: '#5865f2',
    paths: (
      <>
        <path d="M7 6.5C8.5 5.8 10 5.5 12 5.5s3.5.3 5 1c1.6 2.4 2.5 5 2.5 8.5-1.4 1.2-3 2-4.5 2.5l-1-2M7 6.5C5.4 8.9 4.5 11.5 4.5 15c1.4 1.2 3 2 4.5 2.5l1-2M8 15c2.6 1 5.4 1 8 0" />
        <circle cx="9.5" cy="11.5" r="1.2" />
        <circle cx="14.5" cy="11.5" r="1.2" />
      </>
    ),
  },
  telegram: {
    color: '#26a5e4',
    paths: <path d="M21 4 3 11l6 2.5M21 4l-3 16-6.5-5M21 4 9 13.5v5.5l2.5-4" />,
  },
  mqtt: {
    color: '#b665c9',
    paths: (
      <>
        <circle cx="5" cy="19" r="1.5" />
        <path d="M4 13a7 7 0 0 1 7 7M4 8a12 12 0 0 1 12 12M4 3a17 17 0 0 1 17 17" />
      </>
    ),
  },
};

function KindIcon({ kind, size = 24 }: Readonly<{ kind: WebhookKind; size?: number }>) {
  const icon = KIND_ICONS[kind];
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke={icon.color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icon.paths}
    </svg>
  );
}

// One card per kind, with its icon, instead of a drop-down list
function KindPicker({ value, onChange }: Readonly<{ value: WebhookKind; onChange: (kind: WebhookKind) => void }>) {
  const { t } = useTranslation();
  return (
    <fieldset className="mb-4">
      <legend className="mb-1 block text-sm text-muted">{t('notifications.kind')}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {KINDS.map((kind) => (
          <label
            key={kind}
            className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-md border p-3 text-center text-sm has-[:focus-visible]:outline ${kind === value ? 'border-accent bg-accent/10' : 'border-border hover:bg-bg2'}`}
          >
            <input
              type="radio"
              name="webhook-kind"
              value={kind}
              checked={kind === value}
              onChange={() => onChange(kind)}
              className="sr-only"
            />
            <KindIcon kind={kind} size={28} />
            <span className="font-medium">{t(`notifications.kinds.${kind}`)}</span>
            <span className="text-xs text-muted">{t(`notifications.kindHelp.${kind}`)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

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
    <form onSubmit={submit}>
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <TextField label={t('notifications.name')} value={name} onChange={(e) => setName(e.target.value)} required />
      <KindPicker value={kind} onChange={setKind} />
      {isMqtt ? (
        <>
          <p className="mb-2 text-xs text-muted">{t('notifications.targetHint.mqtt')}</p>
          <MqttBrokerFields value={broker} onChange={setBroker} />
        </>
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
          required
        />
      )}
      <div className="mb-4 space-y-2">
        <CheckboxField
          label={t('notifications.onBans')}
          checked={onBans}
          onChange={(e) => setOnBans(e.target.checked)}
        />
        <CheckboxField
          label={t('notifications.onActions')}
          checked={onActions}
          onChange={(e) => setOnActions(e.target.checked)}
        />
        <CheckboxField
          label={t('notifications.onProblems')}
          checked={onProblems}
          onChange={(e) => setOnProblems(e.target.checked)}
        />
      </div>
      {isMqtt && <MqttOptionsFields value={mqtt} onChange={setMqtt} tls={broker.tls} />}
      <FiltersFields value={filters} onChange={setFilters} />
      {kind === 'generic' && (
        <div className="mb-4">
          <CheckboxField
            label={t('notifications.signing.sign')}
            checked={signed}
            onChange={(e) => setSigned(e.target.checked)}
          />
          <p className="text-xs text-muted">{t('notifications.signing.hint')}</p>
        </div>
      )}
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

function WebhookRowView({ webhook }: { webhook: WebhookRow }) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: webhooksKey });
  const onError = (err: Error) => {
    notify('error', errorText(t, err));
    refresh();
  };
  const timezone = useTimeZone();
  const [editing, setEditing] = useState<Filters | null>(null);
  const [mqtt, setMqtt] = useState<MqttOptions | null>(webhook.mqtt);
  const [secret, setSecret] = useState<string | null>(null);
  const patch = useMutation({
    mutationFn: (
      body: Partial<
        Pick<WebhookRow, 'enabled' | 'onBans' | 'onActions' | 'onProblems' | 'jails' | 'activeFrom' | 'activeTo'>
      > & {
        timezone?: string;
        signed?: false;
        mqtt?: MqttOptions;
      },
    ) => api.patch(`/webhooks/${webhook.id}`, body),
    onSuccess: (_done, body) => {
      const key =
        body.enabled === undefined
          ? 'notifications.updated'
          : body.enabled
            ? 'notifications.enabled'
            : 'notifications.disabledToast';
      notify('success', t(key, { name: webhook.name }));
      setEditing(null);
      refresh();
    },
    onError,
  });
  const renew = useMutation({
    mutationFn: () => api.post<{ secret: string }>(`/webhooks/${webhook.id}/secret`),
    onSuccess: (res) => {
      setSecret(res.secret);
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
    <tr>
      {/* Two lines at most per cell: what it is, then its detail */}
      <td>
        <p className="flex items-center gap-2 whitespace-nowrap">
          <KindIcon kind={webhook.kind} size={14} />
          <span className="font-medium">{webhook.name}</span>
          <span className="text-xs text-muted">{t(`notifications.kinds.${webhook.kind}`)}</span>
          {!webhook.enabled && <Badge>{t('notifications.disabled')}</Badge>}
        </p>
        <p className="max-w-sm truncate text-xs text-muted" title={filtersSummary(t, webhook)}>
          {filtersSummary(t, webhook)}
        </p>
      </td>
      <td>
        <p className="max-w-xs truncate font-mono text-xs text-muted" title={webhook.destination}>
          {webhook.destination}
        </p>
      </td>
      <td>
        <div className="flex flex-nowrap gap-4">
          <CheckboxField
            label={t('notifications.onBans')}
            checked={webhook.onBans}
            onChange={(e) => patch.mutate({ onBans: e.target.checked })}
          />
          <CheckboxField
            label={t('notifications.short.actions')}
            title={t('notifications.onActions')}
            checked={webhook.onActions}
            onChange={(e) => patch.mutate({ onActions: e.target.checked })}
          />
          <CheckboxField
            label={t('notifications.short.problems')}
            title={t('notifications.onProblems')}
            checked={webhook.onProblems}
            onChange={(e) => patch.mutate({ onProblems: e.target.checked })}
          />
        </div>
      </td>
      <td>
        {webhook.lastError === null ? (
          <Badge>{t('notifications.neverSent')}</Badge>
        ) : webhook.lastError === '' ? (
          <Badge tone="ok">{t('notifications.sentOk')}</Badge>
        ) : (
          <span className="inline-block max-w-48 truncate align-middle" title={webhook.lastError}>
            <Badge tone="danger">{webhook.lastError}</Badge>
          </span>
        )}
        <p className="mt-1 whitespace-nowrap text-xs text-muted">{formatDate(webhook.lastSentAt)}</p>
      </td>
      <td>
        <div className="flex flex-nowrap justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => patch.mutate({ enabled: !webhook.enabled })}
            disabled={patch.isPending}
          >
            {t(webhook.enabled ? 'notifications.disable' : 'notifications.enable')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => test.mutate()} disabled={test.isPending}>
            {t('notifications.test')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setMqtt(webhook.mqtt);
              setEditing({ jails: webhook.jails, activeFrom: webhook.activeFrom, activeTo: webhook.activeTo });
            }}
          >
            {t('notifications.filters.edit')}
          </Button>
          <ConfirmButton size="sm" confirmLabel={t('common.confirm')} onConfirm={() => remove.mutate()}>
            {t('common.delete')}
          </ConfirmButton>
        </div>
        <Modal
          open={editing !== null}
          title={t('notifications.filters.title', { name: webhook.name })}
          onClose={() => setEditing(null)}
        >
          {editing && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                patch.mutate({ ...editing, timezone, ...(mqtt ? { mqtt } : {}) });
              }}
            >
              {mqtt && (
                <MqttOptionsFields value={mqtt} onChange={setMqtt} tls={webhook.destination.startsWith('mqtts:')} />
              )}
              <FiltersFields value={editing} onChange={setEditing} />
              {webhook.kind === 'generic' && (
                <div className="mb-4 space-y-2 border-border border-t pt-3">
                  <p className="text-sm font-medium">{t('notifications.signing.title')}</p>
                  <p className="text-xs text-muted">{t('notifications.signing.hint')}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={renew.isPending} onClick={() => renew.mutate()}>
                      {t(webhook.signed ? 'notifications.signing.renew' : 'notifications.signing.sign')}
                    </Button>
                    {webhook.signed && (
                      <ConfirmButton
                        size="sm"
                        confirmLabel={t('common.confirm')}
                        onConfirm={() => patch.mutate({ signed: false })}
                      >
                        {t('notifications.signing.stop')}
                      </ConfirmButton>
                    )}
                  </div>
                </div>
              )}
              <div className="flex gap-2">
                <Button type="submit" disabled={patch.isPending}>
                  {t('common.save')}
                </Button>
                <Button variant="secondary" onClick={() => setEditing(null)}>
                  {t('common.cancel')}
                </Button>
              </div>
            </form>
          )}
        </Modal>
        <Modal open={secret !== null} title={t('notifications.signing.title')} onClose={() => setSecret(null)}>
          {secret && <SecretView secret={secret} onDone={() => setSecret(null)} />}
        </Modal>
      </td>
    </tr>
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
          <Table
            columns={[
              t('notifications.name'),
              t('notifications.destination'),
              t('notifications.events'),
              t('notifications.lastSend'),
              '',
            ]}
          >
            {list.data.webhooks.map((w) => (
              <WebhookRowView key={w.id} webhook={w} />
            ))}
          </Table>
        ))}
      <Modal open={creating} title={t('notifications.createTitle')} size="lg" onClose={() => setCreating(false)}>
        {creating && <CreateForm onDone={() => setCreating(false)} onSecret={setSecret} />}
      </Modal>
      <Modal open={secret !== null} title={t('notifications.signing.title')} onClose={() => setSecret(null)}>
        {secret && <SecretView secret={secret} onDone={() => setSecret(null)} />}
      </Modal>
    </div>
  );
}
