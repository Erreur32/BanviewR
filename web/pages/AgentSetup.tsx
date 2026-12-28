import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostRow } from '../../shared/hosts.ts';
import {
  type AgentRights,
  type AgentWay,
  agentCompose,
  agentInstallCommand,
  buildCentralUrl,
  type CentralChoice,
  type CentralWay,
  effectiveRights,
  FULL_RIGHTS,
  presetOf,
  READ_ONLY_RIGHTS,
  type RightsPreset,
  sameMachine,
} from '../agentSetup.ts';
import { api } from '../api.ts';
import { healthQuery, useFormatDateTime } from '../auth.ts';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { ChoiceTiles } from '../components/fields.tsx';
import { SettingFields, SettingRow, SettingsCard, SwitchRow } from '../components/settings.tsx';
import {
  Badge,
  Button,
  ErrorText,
  Intro,
  Modal,
  Notice,
  Segmented,
  SelectField,
  TextField,
} from '../components/ui.tsx';
import { conflictText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

const COLUMNS = 'grid items-start gap-6 lg:grid-cols-2';

type AgentCode = {
  // The instance the code enrols: the window watches it come online
  hostId: number;
  name: string;
  code: string;
  expiresAt: string;
  way?: AgentWay;
  rights?: AgentRights;
  // The agent it replaces ran in Docker: its container must be stopped once the new one is up
  fromContainer?: boolean;
};

export type AgentHost = HostRow & { agent: NonNullable<HostRow['agent']> };
export const isAgentHost = (host: HostRow): host is AgentHost => host.agent !== null;

// Docker or the single binary: the first thing asked
function WayPicker({ way, onChange }: Readonly<{ way: AgentWay; onChange: (way: AgentWay) => void }>) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <ChoiceTiles
        legend={t('instances.agent.way')}
        className="sm:grid-cols-2"
        value={way}
        onChange={onChange}
        options={(['binary', 'docker'] as const).map((value) => ({
          value,
          label: (
            <span className="flex flex-wrap items-center gap-2">
              {t(`instances.agent.ways.${value}.title`)}
              {value === 'binary' && <Badge tone="ok">{t('instances.agent.recommended')}</Badge>}
            </span>
          ),
          hint: t(`instances.agent.ways.${value}.hint`),
        }))}
      />
      {way === 'docker' && <Notice>{t('instances.agent.dockerWarning')}</Notice>}
    </div>
  );
}

// The rights ticked only fill the file or the command: the agent's machine applies them
function RightsPicker({
  way,
  rights,
  onChange,
}: Readonly<{ way: AgentWay; rights: AgentRights; onChange: (rights: AgentRights) => void }>) {
  const { t } = useTranslation();
  // Custom stays open once chosen, even when the boxes end up matching a preset
  const [mode, setMode] = useState<RightsPreset>(presetOf(rights, way));
  const set = (change: Partial<AgentRights>) => onChange(effectiveRights({ ...rights, ...change }));
  const choose = (next: RightsPreset) => {
    setMode(next);
    if (next === 'readOnly') onChange(READ_ONLY_RIGHTS);
    if (next === 'full') onChange(FULL_RIGHTS);
  };
  const right = (key: string, checked: boolean, change: (on: boolean) => Partial<AgentRights>, disabled = false) => (
    <SwitchRow
      label={t(`instances.agent.rights.${key}`)}
      hint={t(`instances.agent.rights.${key}Hint`)}
      checked={checked}
      disabled={disabled}
      onChange={(on) => set(change(on))}
    />
  );
  return (
    <div className="space-y-3">
      <ChoiceTiles
        legend={t('instances.agent.rights.title')}
        className="sm:grid-cols-3"
        value={mode}
        onChange={choose}
        options={(['readOnly', 'full', 'custom'] as const).map((v) => ({
          value: v,
          label: t(`instances.agent.rights.preset.${v}`),
          hint: t(`instances.agent.rights.preset.${v}Hint`),
        }))}
      />
      {mode === 'custom' && (
        <SettingsCard>
          {right('write', rights.write, (write) => ({ write }))}
          {right('configRead', rights.config !== 'off', (on) => ({ config: on ? 'read' : 'off' }))}
          {right(
            'configWrite',
            rights.config === 'write',
            (on) => ({ config: on ? 'write' : 'read' }),
            !rights.write || rights.config === 'off',
          )}
          {right('blocklists', rights.blocklists, (blocklists) => ({ blocklists }), !rights.write)}
          {right('logs', rights.logs, (logs) => ({ logs }))}
          {way === 'binary' && right('autoUpdate', rights.autoUpdate, (autoUpdate) => ({ autoUpdate }))}
        </SettingsCard>
      )}
      <Intro className="text-xs">{t('instances.agent.rights.intro')}</Intro>
    </div>
  );
}

// The rights in one line, under the way chosen
export function rightsSummary(t: TFunction, rights: AgentRights, way: AgentWay) {
  const on = [
    rights.write && t('instances.agent.rights.short.write'),
    rights.config === 'read' && t('instances.agent.rights.short.configRead'),
    rights.config === 'write' && t('instances.agent.rights.short.configWrite'),
    rights.blocklists && t('instances.agent.rights.short.blocklists'),
    rights.logs && t('instances.agent.rights.short.logs'),
    way === 'binary' && rights.autoUpdate && t('instances.agent.rights.short.autoUpdate'),
  ].filter(Boolean);
  const list = on.length > 0 ? on.join(', ') : t('instances.agent.rights.short.none');
  const preset = presetOf(rights, way);
  if (preset === 'custom') return list;
  const name = t(`instances.agent.rights.preset.${preset}`);
  return `${name} (${list})`;
}

type AgentTls = { port: number; fingerprint: string };

// How the agent reaches this server: a domain in https (through a reverse proxy); an IP and port in
// https with this server's own certificate, pinned (AGENT_TLS_PORT); or an IP and port in plain http
// when the path is trusted (LAN, VPN)
function CentralPicker({
  value,
  onChange,
  tls,
}: Readonly<{
  value: CentralChoice;
  onChange: (value: CentralChoice) => void;
  tls: AgentTls | null | undefined;
}>) {
  const { t } = useTranslation();
  const set = (change: Partial<CentralChoice>) => onChange({ ...value, ...change });
  // The https port is this server's AGENT_TLS_PORT; the http one, the page's own
  const pick = (way: CentralWay) =>
    set({ way, port: way === 'ipTls' && tls ? String(tls.port) : window.location.port || '3025' });
  return (
    <SettingsCard title={t('instances.agent.centralUrl')}>
      <div className="px-5 py-4">
        <Segmented
          label={t('instances.agent.centralUrl')}
          value={value.way}
          onChange={pick}
          options={(['domain', 'ipTls', 'ip'] as const).map((v) => ({
            value: v,
            label: t(`instances.agent.central.${v}`),
          }))}
        />
      </div>
      <SettingFields>
        {value.way === 'domain' ? (
          <TextField
            label={t('instances.agent.central.domainLabel')}
            hint={t('instances.agent.centralHint')}
            value={value.domainUrl}
            onChange={(e) => set({ domainUrl: e.target.value })}
            className="max-w-96 font-mono"
          />
        ) : (
          <div className="grid max-w-96 grid-cols-[1fr_6rem] gap-3">
            <TextField
              label={t('instances.agent.central.ipLabel')}
              value={value.ip}
              onChange={(e) => set({ ip: e.target.value })}
              className="font-mono"
            />
            <TextField
              label={t('instances.agent.central.portLabel')}
              value={value.port}
              inputMode="numeric"
              onChange={(e) => set({ port: e.target.value.replace(/\D/g, '').slice(0, 5) })}
              className="font-mono"
            />
          </div>
        )}
      </SettingFields>
      {value.way !== 'domain' && (
        <div className="px-5 py-4">
          {value.way === 'ip' && <Notice>{t('instances.agent.central.plainWarning')}</Notice>}
          {value.way === 'ipTls' && !tls && <Notice>{t('instances.agent.central.tlsOff')}</Notice>}
          {value.way === 'ipTls' && tls && (
            <Notice tone="ok">
              {t('instances.agent.central.pinned')}{' '}
              <code className="break-all font-mono text-xs">{tls.fingerprint}</code>
            </Notice>
          )}
        </div>
      )}
    </SettingsCard>
  );
}

// Enrolled with this code and connected: the pending code is used up and the agent is online
// A used-up code and an expired one look the same (no pending code): past its expiry, only a
// connection seen in time counts, else an agent already online would pass for the new one
function useAgentSynced(hostId: number, expiresAt: string) {
  const [synced, setSynced] = useState(false);
  const expired = Date.now() > Date.parse(expiresAt);
  const host = useQuery({ ...hostsQuery, refetchInterval: synced ? false : 3_000 }).data?.hosts.find(
    (h) => h.id === hostId,
  );
  const now =
    !expired && !!host?.agent && host.agent.enrolled && host.agent.online && host.agent.codeExpiresAt === null;
  useEffect(() => {
    if (now) setSynced(true);
  }, [now]);
  return { synced: synced || now, expired, version: host?.agent?.version ?? null };
}

// Waiting for the agent, then confirmed: told once, by a notification too
function AgentSyncStatus({ hostId, name, expiresAt }: Readonly<{ hostId: number; name: string; expiresAt: string }>) {
  const { t } = useTranslation();
  const { synced, expired, version } = useAgentSynced(hostId, expiresAt);
  const told = useRef(false);
  useEffect(() => {
    if (synced && !told.current) {
      told.current = true;
      notify('success', t('instances.agent.syncedToast', { name }));
    }
  }, [synced, name, t]);
  if (synced) return <Notice tone="ok">{t('instances.agent.synced', { name, version: version ?? '?' })}</Notice>;
  return expired ? (
    <Notice tone="warn">{t('instances.agent.expired', { name })}</Notice>
  ) : (
    <Notice tone="accent">{t('instances.agent.waiting', { name })}</Notice>
  );
}

// Shown once: the server only keeps the code's hash. A new code from an instance row comes
// without choices: they are asked here, open.
function AgentCodeCard({ agent, onClose }: Readonly<{ agent: AgentCode; onClose: () => void }>) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const [centralChoice, setCentralChoice] = useState<CentralChoice>({
    way: 'domain',
    domainUrl: window.location.origin,
    ip: window.location.hostname,
    port: window.location.port || '3025',
  });
  const tls = useQuery({
    queryKey: ['agents', 'tls'],
    queryFn: () => api.get<{ tls: AgentTls | null }>('/agents/tls'),
  }).data?.tls;
  const central = buildCentralUrl(centralChoice);
  const pin = centralChoice.way === 'ipTls' ? (tls?.fingerprint ?? null) : null;
  const [way, setWay] = useState<AgentWay>(agent.way ?? 'binary');
  const [rights, setRights] = useState<AgentRights>(agent.rights ?? READ_ONLY_RIGHTS);
  const [choosing, setChoosing] = useState(!agent.way);
  const version = useQuery(healthQuery).data?.version ?? '';
  const effective = effectiveRights(rights);
  const binary = way === 'binary';
  const text = binary
    ? agentInstallCommand(central, agent.code, version, effective, pin)
    : agentCompose(central, agent.code, effective, pin);
  // Pinned https without this server's TLS port: no fingerprint to give, the command could not work
  const blocked = centralChoice.way === 'ipTls' && !pin;
  const label = binary ? t('instances.agent.command') : 'docker-compose.yml';

  return (
    <div className="space-y-5">
      <div className="grid gap-3 lg:grid-cols-2">
        <Notice>{t('instances.agent.codeWarning', { time: formatDateTime(agent.expiresAt) })}</Notice>
        <AgentSyncStatus hostId={agent.hostId} name={agent.name} expiresAt={agent.expiresAt} />
      </div>
      <div className={COLUMNS}>
        <div className="space-y-5">
          {choosing ? (
            <>
              <WayPicker way={way} onChange={setWay} />
              <RightsPicker way={way} rights={rights} onChange={setRights} />
            </>
          ) : (
            <SettingsCard title={t('instances.agent.chosen')}>
              <SettingRow label={t(`instances.agent.ways.${way}.title`)} hint={rightsSummary(t, effective, way)}>
                <Button variant="secondary" onClick={() => setChoosing(true)}>
                  {t('instances.agent.change')}
                </Button>
              </SettingRow>
            </SettingsCard>
          )}
          <CentralPicker value={centralChoice} onChange={setCentralChoice} tls={tls} />
        </div>
        <div className="space-y-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {binary ? (
              <li>{t('instances.agent.binaryStep1')}</li>
            ) : (
              <>
                <li>{t('instances.agent.step1')}</li>
                <li>
                  {t('instances.agent.step2')} <code className="font-mono">docker compose up -d</code>
                </li>
              </>
            )}
            <li>{t('instances.agent.step3')}</li>
          </ol>
          {blocked ? (
            <p className="text-muted text-sm">{t('instances.agent.central.noCommand')}</p>
          ) : (
            <CodeBlock label={label} code={text} wrap={binary} />
          )}
          {binary && agent.fromContainer && (
            <Notice>
              {t('instances.agent.stopContainer')} <code className="font-mono">docker compose down</code>
            </Notice>
          )}
          {!binary && !choosing && <Notice>{t('instances.agent.dockerWarning')}</Notice>}
          {binary && <p className="text-muted text-xs">{t('instances.agent.binaryNote')}</p>}
          <SettingsCard title={t('instances.agent.later.title')}>
            <div className="space-y-2 px-5 py-4 text-xs">
              <p className="text-muted">{t(`instances.agent.later.${way}`)}</p>
              <code className="block break-all font-mono">
                {binary
                  ? 'sudo nano /etc/banviewr-agent/agent.env && sudo systemctl restart banviewr-agent'
                  : 'nano docker-compose.yml && docker compose up -d'}
              </code>
            </div>
          </SettingsCard>
        </div>
      </div>
      <div className="flex justify-end">
        <Button onClick={onClose}>{t('instances.agent.done')}</Button>
      </div>
    </div>
  );
}

// A new machine, or the agent of an instance already here (reinstalled, moved to the binary):
// then the code is made on that instance, which keeps its history and blocklists
function AgentForm({
  replace,
  onCreated,
  onCancel,
}: Readonly<{
  replace: AgentHost | null;
  onCreated: (agent: AgentCode) => void;
  onCancel: () => void;
}>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const agentHosts = (useQuery(hostsQuery).data?.hosts ?? []).filter(isAgentHost);
  const [target, setTarget] = useState<number | 'new'>(replace?.id ?? 'new');
  const [name, setName] = useState('');
  const [way, setWay] = useState<AgentWay>('binary');
  const [rights, setRights] = useState<AgentRights>(replace?.agent.lastRights ?? READ_ONLY_RIGHTS);
  const replaced = target === 'new' ? null : (agentHosts.find((host) => host.id === target) ?? null);
  const lookalikes = target === 'new' ? sameMachine(name, agentHosts) : [];

  // Replacing starts from the rights its agent last had
  function pick(next: number | 'new') {
    setTarget(next);
    const host = agentHosts.find((h) => h.id === next);
    setRights(host ? host.agent.lastRights : READ_ONLY_RIGHTS);
  }

  const create = useMutation({
    mutationFn: () =>
      replaced
        ? api.post<{ code: string; expiresAt: string; host?: HostRow }>(`/agents/${replaced.id}/code`)
        : api.post<{ code: string; expiresAt: string; host?: HostRow }>('/agents', { name }),
    onSuccess: (res) => {
      const shown = replaced?.name ?? name;
      const hostId = replaced?.id ?? res.host?.id ?? 0;
      queryClient.invalidateQueries({ queryKey: hostsQuery.queryKey });
      onCreated({
        hostId,
        name: shown,
        code: res.code,
        expiresAt: res.expiresAt,
        way,
        rights,
        fromContainer: replaced?.agent.runtime === 'container',
      });
      notify('warning', t('instances.codeCopyNow', { name: shown }));
      setName('');
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Intro>{t('instances.agent.intro')}</Intro>
      <ErrorText>{create.error && conflictText(t, create.error, 'instances.conflict')}</ErrorText>
      <div className={COLUMNS}>
        <div className="space-y-5">
          <SettingsCard title={t('instances.agent.machine')}>
            <SettingFields>
              {agentHosts.length > 0 && (
                <SelectField
                  label={t('instances.agent.target')}
                  hint={t(replaced ? 'instances.agent.targetReplaceHint' : 'instances.agent.targetNewHint')}
                  value={String(target)}
                  onChange={(e) => pick(e.target.value === 'new' ? 'new' : Number(e.target.value))}
                >
                  <option value="new">{t('instances.agent.targetNew')}</option>
                  {agentHosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {t('instances.agent.targetReplace', { name: host.name })}
                    </option>
                  ))}
                </SelectField>
              )}
              {!replaced && (
                <TextField
                  label={t('instances.name')}
                  hint={t('instances.agent.nameHint')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="max-w-72"
                  maxLength={64}
                  required
                />
              )}
              {lookalikes.map((host) => (
                <div key={host.id} className="mb-4">
                  <Notice>
                    <p className="mb-2">{t('instances.agent.lookalike', { name: host.name })}</p>
                    <Button size="sm" variant="secondary" onClick={() => pick(host.id)}>
                      {t('instances.agent.replaceIt', { name: host.name })}
                    </Button>
                  </Notice>
                </div>
              ))}
              {replaced && (
                <div className="mb-4">
                  <Notice tone="accent">{t('instances.agent.replaceNote', { name: replaced.name })}</Notice>
                </div>
              )}
            </SettingFields>
          </SettingsCard>
          <WayPicker way={way} onChange={setWay} />
        </div>
        {/* key: another machine starts from the rights of its own agent */}
        <RightsPicker key={target} way={way} rights={rights} onChange={setRights} />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t(replaced ? 'instances.agent.replaceCreate' : 'instances.agent.create')}
        </Button>
      </div>
    </form>
  );
}

// Name and choices first, then the code and what to run, shown once in the same window
export function AgentDialog({
  open,
  replace,
  onClose,
}: Readonly<{
  open: boolean;
  replace: AgentHost | null;
  onClose: () => void;
}>) {
  const { t } = useTranslation();
  const [agent, setAgent] = useState<AgentCode | null>(null);
  function close() {
    setAgent(null);
    onClose();
  }
  return (
    <Modal
      open={open}
      size="full"
      title={agent ? t('instances.agent.codeTitle', { name: agent.name }) : t('instances.agent.title')}
      onClose={close}
    >
      {agent ? (
        <AgentCodeCard agent={agent} onClose={close} />
      ) : (
        // key starts the form again for another instance
        <AgentForm key={replace?.id ?? 'new'} replace={replace} onCreated={setAgent} onCancel={close} />
      )}
    </Modal>
  );
}
