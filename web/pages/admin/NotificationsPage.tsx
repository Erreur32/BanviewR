import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WebhookKind, WebhookRow } from '../../../shared/notifications.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import {
  Badge,
  Button,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Modal,
  SelectField,
  Table,
  TextField,
} from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { type Filters, FiltersFields, filtersSummary, NO_FILTERS, SecretView, useTimeZone } from './WebhookFilters.tsx';

const KINDS: WebhookKind[] = ['generic', 'discord', 'telegram', 'mqtt'];
const webhooksKey = ['webhooks'];

function CreateForm({ onDone, onSecret }: Readonly<{ onDone: () => void; onSecret: (secret: string) => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<WebhookKind>('generic');
  const [target, setTarget] = useState('');
  const [chatId, setChatId] = useState('');
  const [onBans, setOnBans] = useState(true);
  const [onActions, setOnActions] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [signed, setSigned] = useState(false);
  const timezone = useTimeZone();

  const create = useMutation({
    mutationFn: () =>
      api.post<{ secret: string | null }>('/webhooks', {
        name,
        kind,
        target,
        chatId: kind === 'telegram' ? chatId : null,
        onBans,
        onActions,
        ...filters,
        timezone,
        signed: kind === 'generic' && signed,
      }),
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
      <SelectField
        label={t('notifications.kind')}
        value={kind}
        onChange={(e) => setKind(e.target.value as WebhookKind)}
      >
        {KINDS.map((k) => (
          <option key={k} value={k}>
            {t(`notifications.kinds.${k}`)}
          </option>
        ))}
      </SelectField>
      <TextField
        label={t(kind === 'telegram' ? 'notifications.botToken' : 'notifications.url')}
        hint={t(`notifications.targetHint.${kind}`)}
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        type={kind === 'telegram' ? 'password' : 'url'}
        autoComplete="off"
        required
      />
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
      </div>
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
  const [secret, setSecret] = useState<string | null>(null);
  const patch = useMutation({
    mutationFn: (
      body: Partial<Pick<WebhookRow, 'enabled' | 'onBans' | 'onActions' | 'jails' | 'activeFrom' | 'activeTo'>> & {
        timezone?: string;
        signed?: false;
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
      <td>
        {webhook.name} {!webhook.enabled && <Badge>{t('notifications.disabled')}</Badge>}
        <p className="text-xs text-muted">{t(`notifications.kinds.${webhook.kind}`)}</p>
        <p className="max-w-xs text-xs text-muted">{filtersSummary(t, webhook)}</p>
      </td>
      <td className="font-mono text-xs text-muted">{webhook.destination}</td>
      <td>
        <div className="space-y-1">
          <CheckboxField
            label={t('notifications.onBans')}
            checked={webhook.onBans}
            onChange={(e) => patch.mutate({ onBans: e.target.checked })}
          />
          <CheckboxField
            label={t('notifications.onActions')}
            checked={webhook.onActions}
            onChange={(e) => patch.mutate({ onActions: e.target.checked })}
          />
        </div>
      </td>
      <td>
        {webhook.lastError === null ? (
          <Badge>{t('notifications.neverSent')}</Badge>
        ) : webhook.lastError === '' ? (
          <Badge tone="ok">{t('notifications.sentOk')}</Badge>
        ) : (
          <Badge tone="danger">{webhook.lastError}</Badge>
        )}
        <p className="mt-1 whitespace-nowrap text-xs text-muted">{formatDate(webhook.lastSentAt)}</p>
      </td>
      <td>
        <div className="flex flex-wrap justify-end gap-2">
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
            onClick={() =>
              setEditing({ jails: webhook.jails, activeFrom: webhook.activeFrom, activeTo: webhook.activeTo })
            }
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
                patch.mutate({ ...editing, timezone });
              }}
            >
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
        <h1 className="text-xl font-semibold">{t('notifications.title')}</h1>
        <Button onClick={() => setCreating(true)}>{t('notifications.addButton')}</Button>
      </div>
      <p className="text-sm text-muted">{t('notifications.intro')}</p>
      <p className="rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-sm">{t('notifications.privacy')}</p>
      <ErrorText>{list.error && errorText(t, list.error)}</ErrorText>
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
