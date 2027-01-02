import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Scope, TOKEN_DAYS, type TokenRow } from '../../../shared/auth.ts';
import { banTarget } from '../../../shared/fail2ban.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import { ChipToggle, ChoiceTiles, inputClass } from '../../components/fields.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { SettingFields, SettingRow, SettingsCard, SwitchRow } from '../../components/settings.tsx';
import {
  Badge,
  Button,
  ConfirmButton,
  ErrorText,
  Modal,
  Notice,
  Page,
  Segmented,
  Table,
  TextField,
} from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { hostsQuery } from '../../hosts.ts';
import { notify } from '../../stores/notificationStore.ts';

const SCOPES: Scope[] = ['read', 'write', 'admin'];
const tokensKey = ['tokens'];

type TokenStatus = 'active' | 'expired' | 'revoked';

function tokenStatus(token: TokenRow): TokenStatus {
  if (token.revokedAt) return 'revoked';
  if (token.expiresAt && new Date(token.expiresAt) <= new Date()) return 'expired';
  return 'active';
}

// Shown once after creation: only the hash is stored server side
function SecretView({ secret, onClose }: Readonly<{ secret: string; onClose: () => void }>) {
  const { t } = useTranslation();
  // The clipboard API only exists on HTTPS or localhost, the field stays selectable otherwise
  const canCopy = window.isSecureContext && 'clipboard' in navigator;

  async function copy() {
    await navigator.clipboard.writeText(secret);
    notify('success', t('tokens.copied'));
  }

  return (
    <div>
      <div className="mb-3">
        <Notice>{t('tokens.secretWarning')}</Notice>
      </div>
      <div className="mb-3 flex gap-2">
        <input
          readOnly
          value={secret}
          aria-label={t('tokens.secret')}
          onFocus={(e) => e.target.select()}
          className={`${inputClass} w-full font-mono`}
        />
        {canCopy && (
          <Button variant="secondary" onClick={copy}>
            {t('tokens.copy')}
          </Button>
        )}
      </div>
      <p className="mb-3 text-xs text-muted">
        {t('tokens.usage')} <code className="font-mono">Authorization: Bearer {'<token>'}</code>
      </p>
      <div className="flex justify-end">
        <Button onClick={onClose}>{t('tokens.secretSaved')}</Button>
      </div>
    </div>
  );
}

function CreateTokenForm({
  onCreated,
  onCancel,
}: Readonly<{ onCreated: (name: string, secret: string) => void; onCancel: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [level, setLevel] = useState<Scope>('read');
  const [expiresInDays, setExpiresInDays] = useState(String(TOKEN_DAYS));
  const [from, setFrom] = useState('');
  const [hostIds, setHostIds] = useState<number[]>([]);
  // Every instance by default, those added later included: the list only when choosing
  const [choosing, setChoosing] = useState(false);
  const [direct, setDirect] = useState(false);
  const [mcpOnly, setMcpOnly] = useState(false);
  const hosts = useQuery(hostsQuery);
  const writes = level !== 'read';
  // The admin scope is global, the server refuses it on a limited token
  const limitable = level !== 'admin';
  // An empty list would mean every instance: one must be picked
  const nonePicked = limitable && choosing && hostIds.length === 0;

  const allowedIps = from.split(/[\s,;]+/).filter(Boolean);
  const badIp = allowedIps.find((entry) => !banTarget.safeParse(entry).success);

  const create = useMutation({
    mutationFn: () =>
      api.post<{ token: TokenRow; secret: string }>('/tokens', {
        name,
        // Each level holds the ones before it
        scopes: SCOPES.slice(0, SCOPES.indexOf(level) + 1),
        hostIds: limitable && choosing ? hostIds : null,
        expiresInDays: expiresInDays ? Number(expiresInDays) : null,
        allowedIps: allowedIps.length > 0 ? allowedIps : null,
        mcpDirectWrite: writes && direct,
        mcpOnly,
      }),
    onSuccess: ({ token, secret }) => {
      queryClient.invalidateQueries({ queryKey: tokensKey });
      onCreated(token.name, secret);
      notify('warning', t('tokens.copyNow', { name: token.name }));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-5">
          <SettingsCard title={t('tokens.token')}>
            <SettingFields>
              <TextField
                label={t('tokens.name')}
                hint={t('tokens.nameHint')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="max-w-72"
                maxLength={64}
                required
              />
              <TextField
                label={t('tokens.expiresInDays')}
                hint={t('tokens.expiresHint')}
                type="number"
                min={1}
                max={3650}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
              />
              <TextField
                label={t('tokens.allowedIps')}
                hint={t('tokens.allowedIpsHint')}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder="192.168.1.20, 10.0.0.0/24"
                aria-invalid={badIp !== undefined}
              />
              <ErrorText>{badIp !== undefined && t('tokens.allowedIpsBad', { entry: badIp })}</ErrorText>
            </SettingFields>
          </SettingsCard>
          <ChoiceTiles
            legend={t('tokens.scopes')}
            className="sm:grid-cols-3"
            value={level}
            onChange={setLevel}
            options={SCOPES.map((scope) => ({
              value: scope,
              label: t(`tokens.scope.${scope}`),
              hint: t(`tokens.scopeHint.${scope}`),
            }))}
          />
        </div>
        <div className="space-y-5">
          <SettingsCard title={t('tokens.instances')}>
            <SettingRow
              label={t(limitable && choosing ? 'tokens.fixedInstances' : 'tokens.allAndFuture')}
              hint={t(limitable ? 'tokens.instancesHint' : 'tokens.instancesAdminHint')}
            >
              {limitable && (
                <Segmented
                  label={t('tokens.instances')}
                  value={choosing ? 'some' : 'all'}
                  onChange={(which) => setChoosing(which === 'some')}
                  options={[
                    { value: 'all', label: t('notifications.filters.all') },
                    { value: 'some', label: t('notifications.filters.choose') },
                  ]}
                />
              )}
            </SettingRow>
            {limitable && choosing && (
              <div className="flex flex-wrap gap-2 px-5 py-4">
                {hosts.data?.hosts.map((host) => (
                  <ChipToggle
                    key={host.id}
                    label={host.name}
                    checked={hostIds.includes(host.id)}
                    onChange={(e) =>
                      setHostIds((prev) =>
                        e.target.checked ? [...prev, host.id] : prev.filter((id) => id !== host.id),
                      )
                    }
                  />
                ))}
              </div>
            )}
          </SettingsCard>
          <SettingsCard title={t('tokens.usedBy')}>
            <SwitchRow
              label={t('tokens.mcpOnly')}
              hint={t('tokens.mcpOnlyHint')}
              checked={mcpOnly}
              onChange={setMcpOnly}
            />
            {/* Off by default: each MCP change waits for a person on the approvals page. A read-only
                token changes nothing, so it has nothing to approve. */}
            {writes && (
              <SwitchRow
                label={t('tokens.mcpDirect')}
                hint={t('tokens.mcpDirectHint')}
                checked={direct}
                onChange={setDirect}
              />
            )}
          </SettingsCard>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending || nonePicked || badIp !== undefined}>
          {t('tokens.createSubmit')}
        </Button>
      </div>
    </form>
  );
}

const STATUS_TONE = { active: 'ok', expired: 'neutral', revoked: 'danger' } as const;

function TokenRowView({ token }: { token: TokenRow }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const formatDate = useFormatDateTime();
  const status = tokenStatus(token);
  const hosts = useQuery(hostsQuery);
  // A removed instance keeps its id in the token, shown as #id
  const hostNames = (ids: number[]) =>
    ids.map((id) => hosts.data?.hosts.find((h) => h.id === id)?.name ?? `#${id}`).join(', ');
  const mutationOpts = (done: string) => ({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tokensKey });
      notify('success', t(done, { name: token.name }));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const revoke = useMutation({
    mutationFn: () => api.post(`/tokens/${token.id}/revoke`),
    ...mutationOpts('tokens.revoked'),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/tokens/${token.id}`),
    ...mutationOpts('tokens.deleted'),
  });

  return (
    <tr>
      <td>
        <p className="font-medium">{token.name}</p>
        <p className="font-mono text-xs text-muted">{token.prefix}...</p>
        {token.allowedIps && (
          <p className="whitespace-normal text-xs text-muted">
            {t('tokens.onlyFrom', { ips: token.allowedIps.join(', ') })}
          </p>
        )}
      </td>
      <td>
        <div className="flex flex-wrap gap-1">
          {token.scopes.map((s) => (
            <Badge key={s}>{s}</Badge>
          ))}
          {token.mcpOnly && <Badge tone="accent">{t('tokens.mcpOnlyBadge')}</Badge>}
          {token.mcpDirectWrite && <Badge tone="danger">{t('tokens.mcpDirectBadge')}</Badge>}
        </div>
      </td>
      <td>
        {/* Every instance follows the ones added later; a fixed list never grows by itself */}
        {token.hostIds ? (
          <span title={t('tokens.fixedHint')}>
            <Badge>{t('tokens.fixedInstances')}</Badge>
            <span className="ml-1 text-xs text-muted">{hostNames(token.hostIds)}</span>
          </span>
        ) : (
          <span title={t('tokens.followsHint')}>
            <Badge tone="accent">{t('tokens.allAndFuture')}</Badge>
          </span>
        )}
      </td>
      <td>
        <Badge tone={STATUS_TONE[status]}>{t(`tokens.status.${status}`)}</Badge>
      </td>
      <td className="whitespace-nowrap text-muted">{formatDate(token.expiresAt) || t('tokens.noExpiry')}</td>
      <td className="whitespace-nowrap text-muted">{formatDate(token.lastUsedAt) || t('users.never')}</td>
      <td>
        <div className="flex justify-end">
          <ConfirmButton
            size="sm"
            confirmLabel={t('common.confirm')}
            onConfirm={() => (status === 'revoked' ? remove : revoke).mutate()}
            disabled={remove.isPending || revoke.isPending}
          >
            {t(status === 'revoked' ? 'common.delete' : 'tokens.revoke')}
          </ConfirmButton>
        </div>
      </td>
    </tr>
  );
}

export function TokensPage() {
  const { t } = useTranslation();
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const tokens = useQuery({ queryKey: tokensKey, queryFn: () => api.get<{ tokens: TokenRow[] }>('/tokens') });

  return (
    <Page
      icon="tokens"
      title={t('tokens.title')}
      intro={t('tokens.intro')}
      actions={<Button onClick={() => setCreating(true)}>{t('tokens.addButton')}</Button>}
    >
      <QueryStatus query={tokens} />
      {tokens.data &&
        (tokens.data.tokens.length === 0 ? (
          <p className="text-sm text-muted">{t('tokens.empty')}</p>
        ) : (
          <Table
            columns={[
              t('tokens.name'),
              t('tokens.scopes'),
              t('tokens.instances'),
              t('tokens.statusLabel'),
              t('tokens.expiresAt'),
              t('tokens.lastUsed'),
              '',
            ]}
          >
            {tokens.data.tokens.map((token) => (
              <TokenRowView key={token.id} token={token} />
            ))}
          </Table>
        ))}
      <Modal open={creating} title={t('tokens.createTitle')} size="xl" onClose={() => setCreating(false)}>
        {creating && (
          <CreateTokenForm
            onCancel={() => setCreating(false)}
            onCreated={(name, secret) => {
              setCreating(false);
              setCreated({ name, secret });
            }}
          />
        )}
      </Modal>
      {/* Shown once: only the hash is kept, closing it is saying the secret is saved */}
      <Modal
        open={created !== null}
        title={created ? t('tokens.secretTitle', { name: created.name }) : ''}
        size="lg"
        onClose={() => setCreated(null)}
      >
        {created && <SecretView secret={created.secret} onClose={() => setCreated(null)} />}
      </Modal>
    </Page>
  );
}
