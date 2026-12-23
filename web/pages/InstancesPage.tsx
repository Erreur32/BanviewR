import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { type ButtonHTMLAttributes, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EmbeddedStatus, HostRow } from '../../shared/hosts.ts';
import {
  type AgentRights,
  type AgentWay,
  agentCompose,
  agentInstallCommand,
  agentUpdateCommand,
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
import { healthQuery, useCurrentUser, useFormatDateTime } from '../auth.ts';
import { useHost } from '../components/HostSwitch.tsx';
import { type IconName, NavIcon } from '../components/NavIcon.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Modal,
  Notice,
  Segmented,
  SelectField,
  Table,
  TextField,
} from '../components/ui.tsx';
import { conflictText, errorText } from '../errors.ts';
import { hostsQuery, placeOf } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import { DiagnosticsModal } from './Diagnostics.tsx';

function DetectionCard() {
  const { t } = useTranslation();
  const health = useQuery(healthQuery);
  const detection = health.data?.fail2ban;
  if (!detection) return null;
  return (
    <Card title={t('instances.detectionTitle')}>
      <p className="text-sm">
        <Badge tone={detection.mode === 'external' ? 'ok' : 'neutral'}>{t(`instances.mode.${detection.mode}`)}</Badge>{' '}
        {t(`instances.reason.${detection.reason}`)}
      </p>
    </Card>
  );
}

// Admins only: the routes refuse everyone else
type EmbeddedResult = { embedded: EmbeddedStatus; callerIp: string };

// Where the bans land, what is never banned, the trial and the way back: read before the firewall changes
function EmbeddedStartDialog({
  open,
  status,
  callerIp,
  onStart,
  onClose,
}: {
  open: boolean;
  status: EmbeddedStatus;
  callerIp: string;
  onStart: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [understood, setUnderstood] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (open && !el?.open) {
      setUnderstood(false);
      el?.showModal();
    }
    if (!open && el?.open) el.close();
  }, [open]);

  const k = 'instances.embedded.warn';
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      className="m-auto w-full max-w-lg rounded-lg border border-border bg-bg1 p-6 text-text backdrop:bg-black/60"
    >
      <h2 className="mb-3 text-base font-semibold">{t(`${k}.title`)}</h2>
      <ul className="mb-4 list-disc space-y-2 pl-5 text-sm">
        <li>{t(`${k}.machine.${status.machine.kind}`, { name: status.machine.name ?? '?' })}</li>
        {!status.hostNetwork && <li className="text-danger">{t(`${k}.noHostNetwork`)}</li>}
        <li>{t(`${k}.ignored`, { ip: callerIp })}</li>
        <li>{t(`${k}.trial`)}</li>
        <li>
          {t(`${k}.rescue`)} <code className="font-mono text-xs">docker stop banviewr</code>
        </li>
      </ul>
      {open && (
        <CheckboxField
          label={t(`${k}.understood`)}
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
        />
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" disabled={!understood} onClick={onStart}>
          {t(`${k}.start`)}
        </Button>
      </div>
    </dialog>
  );
}

function EmbeddedCard() {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const query = useQuery({
    queryKey: ['embedded'],
    queryFn: () => api.get<EmbeddedResult>('/embedded'),
    // A trial stops on its own: show it when it does
    refetchInterval: (q) => (q.state.data?.embedded.trialUntil ? 10_000 : false),
  });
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
  if (embedded?.blockedBy === 'HOST_FAIL2BAN' && !embedded.running)
    return (
      <Card title={t('instances.embedded.title')}>
        <p className="text-sm text-muted">
          <Badge>{t('instances.embedded.notNeeded')}</Badge> {t('instances.embedded.blocked.HOST_FAIL2BAN')}
        </p>
      </Card>
    );

  return (
    <Card title={t('instances.embedded.title')}>
      <QueryStatus query={query} />
      {embedded && query.data && (
        <div className="space-y-2 text-sm">
          <p>
            {embedded.running ? (
              <Badge tone="ok">{t('instances.embedded.running', { pid: embedded.pid })}</Badge>
            ) : (
              <Badge>{t('instances.embedded.stopped')}</Badge>
            )}{' '}
            {embedded.blockedBy && t(`instances.embedded.blocked.${embedded.blockedBy}`)}
          </p>
          {embedded.trialUntil && (
            <div className="rounded-md border border-[#d29922] bg-[#bb800926] p-3">
              <p className="mb-2">
                {t('instances.embedded.trialRunning', { time: formatDateTime(embedded.trialUntil) })}
              </p>
              <Button size="sm" onClick={() => change.mutate('confirm')} disabled={change.isPending}>
                {t('instances.embedded.confirm')}
              </Button>
            </div>
          )}
          <p className="text-muted">
            {t(`instances.embedded.warn.machine.${embedded.machine.kind}`, { name: embedded.machine.name ?? '?' })}
          </p>
          {!embedded.hostNetwork && <p className="text-danger">{t('instances.embedded.warn.noHostNetwork')}</p>}
          {embedded.trustedIp && (
            <p className="text-muted">{t('instances.embedded.trustedIp', { ip: embedded.trustedIp })}</p>
          )}
          {embedded.firewall && (
            <p className="text-muted">
              {t('instances.embedded.firewall', { backend: embedded.firewall.backend })}{' '}
              {t(embedded.firewall.dockerUser ? 'instances.embedded.dockerUser' : 'instances.embedded.noDockerUser')}
            </p>
          )}
          {embedded.stopReason && (
            <p className="text-danger">
              {t(`instances.embedded.stopReason.${embedded.stopReason}`)}
              {embedded.lastError && <span className="block font-mono text-xs">{embedded.lastError}</span>}
            </p>
          )}
          <p className="text-muted">
            {t('instances.embedded.intro')} <span className="font-mono text-xs">{embedded.confDir}/jail.d/</span>
          </p>
          {embedded.running ? (
            <ConfirmButton
              size="sm"
              confirmLabel={t('common.confirm')}
              onConfirm={() => change.mutate('stop')}
              disabled={change.isPending}
            >
              {t('instances.embedded.stop')}
            </ConfirmButton>
          ) : (
            <Button size="sm" onClick={() => setAsking(true)} disabled={change.isPending || !!embedded.blockedBy}>
              {t('instances.embedded.start')}
            </Button>
          )}
          <EmbeddedStartDialog
            open={asking}
            status={embedded}
            callerIp={query.data.callerIp}
            onClose={() => setAsking(false)}
            onStart={() => {
              setAsking(false);
              change.mutate('start');
            }}
          />
        </div>
      )}
    </Card>
  );
}

export type AgentCode = {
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

type AgentHost = HostRow & { agent: NonNullable<HostRow['agent']> };
const isAgentHost = (host: HostRow): host is AgentHost => host.agent !== null;

// Docker or the single binary, as two big buttons: the first thing asked
function WayPicker({ way, onChange }: { way: AgentWay; onChange: (way: AgentWay) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset className="mb-4">
      <legend className="mb-1 text-sm text-muted">{t('instances.agent.way')}</legend>
      <div className="grid grid-cols-2 gap-2">
        {(['binary', 'docker'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={way === value}
            onClick={() => onChange(value)}
            className={`rounded-lg border p-3 text-left ${way === value ? 'border-accent bg-accent/10' : 'border-border hover:border-accent/60'}`}
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              {t(`instances.agent.ways.${value}.title`)}
              {value === 'binary' && <Badge tone="ok">{t('instances.agent.recommended')}</Badge>}
            </span>
            <span className="block text-xs text-muted">{t(`instances.agent.ways.${value}.hint`)}</span>
          </button>
        ))}
      </div>
      {way === 'docker' && (
        <div className="mt-2">
          <Notice>{t('instances.agent.dockerWarning')}</Notice>
        </div>
      )}
    </fieldset>
  );
}

// The rights ticked only fill the file or the command: the agent's machine applies them
function RightsPicker({
  way,
  rights,
  onChange,
}: {
  way: AgentWay;
  rights: AgentRights;
  onChange: (rights: AgentRights) => void;
}) {
  const { t } = useTranslation();
  // Custom stays open once chosen, even when the boxes end up matching a preset
  const [mode, setMode] = useState<RightsPreset>(presetOf(rights, way));
  const set = (change: Partial<AgentRights>) => onChange(effectiveRights({ ...rights, ...change }));
  const choose = (next: RightsPreset) => {
    setMode(next);
    if (next === 'readOnly') onChange(READ_ONLY_RIGHTS);
    if (next === 'full') onChange(FULL_RIGHTS);
  };
  const box = (key: string, field: ReactNode) => (
    <>
      {field}
      <p className="mb-2 ml-6 text-xs text-muted">{t(`instances.agent.rights.${key}Hint`)}</p>
    </>
  );
  return (
    <fieldset className="mb-4 space-y-2">
      <legend className="mb-1 text-sm text-muted">{t('instances.agent.rights.title')}</legend>
      <p className="text-xs text-muted">{t('instances.agent.rights.intro')}</p>
      <Segmented
        label={t('instances.agent.rights.title')}
        value={mode}
        onChange={choose}
        options={(['readOnly', 'full', 'custom'] as const).map((v) => ({
          value: v,
          label: t(`instances.agent.rights.preset.${v}`),
        }))}
      />
      <p className="text-xs text-muted">{t(`instances.agent.rights.preset.${mode}Hint`)}</p>
      {mode === 'custom' && (
        <div className="rounded-md border border-border p-3">
          {box(
            'write',
            <CheckboxField
              label={t('instances.agent.rights.write')}
              checked={rights.write}
              onChange={(e) => set({ write: e.target.checked })}
            />,
          )}
          {box(
            'configRead',
            <CheckboxField
              label={t('instances.agent.rights.configRead')}
              checked={rights.config !== 'off'}
              onChange={(e) => set({ config: e.target.checked ? 'read' : 'off' })}
            />,
          )}
          {box(
            'configWrite',
            <CheckboxField
              label={t('instances.agent.rights.configWrite')}
              checked={rights.config === 'write'}
              disabled={!rights.write || rights.config === 'off'}
              onChange={(e) => set({ config: e.target.checked ? 'write' : 'read' })}
            />,
          )}
          {box(
            'blocklists',
            <CheckboxField
              label={t('instances.agent.rights.blocklists')}
              checked={rights.blocklists}
              disabled={!rights.write}
              onChange={(e) => set({ blocklists: e.target.checked })}
            />,
          )}
          {box(
            'logs',
            <CheckboxField
              label={t('instances.agent.rights.logs')}
              checked={rights.logs}
              onChange={(e) => set({ logs: e.target.checked })}
            />,
          )}
          {way === 'binary' &&
            box(
              'autoUpdate',
              <CheckboxField
                label={t('instances.agent.rights.autoUpdate')}
                checked={rights.autoUpdate}
                onChange={(e) => set({ autoUpdate: e.target.checked })}
              />,
            )}
        </div>
      )}
    </fieldset>
  );
}

// The rights in one line, under the way chosen
function rightsSummary(t: TFunction, rights: AgentRights, way: AgentWay) {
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
  return preset === 'custom' ? list : `${t(`instances.agent.rights.preset.${preset}`)} (${list})`;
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
    <fieldset className="mb-3 space-y-2">
      <legend className="mb-1 text-sm text-muted">{t('instances.agent.centralUrl')}</legend>
      <Segmented
        label={t('instances.agent.centralUrl')}
        value={value.way}
        onChange={pick}
        options={(['domain', 'ipTls', 'ip'] as const).map((v) => ({
          value: v,
          label: t(`instances.agent.central.${v}`),
        }))}
      />
      {value.way === 'domain' ? (
        <TextField
          label={t('instances.agent.central.domainLabel')}
          hint={t('instances.agent.centralHint')}
          value={value.domainUrl}
          onChange={(e) => set({ domainUrl: e.target.value })}
        />
      ) : (
        <div className="grid grid-cols-[1fr_7rem] gap-2">
          <TextField
            label={t('instances.agent.central.ipLabel')}
            value={value.ip}
            onChange={(e) => set({ ip: e.target.value })}
          />
          <TextField
            label={t('instances.agent.central.portLabel')}
            value={value.port}
            inputMode="numeric"
            onChange={(e) => set({ port: e.target.value.replace(/\D/g, '').slice(0, 5) })}
          />
        </div>
      )}
      {value.way === 'ipTls' &&
        (tls ? (
          <Notice tone="ok">
            {t('instances.agent.central.pinned')} <code className="break-all font-mono text-xs">{tls.fingerprint}</code>
          </Notice>
        ) : (
          <Notice tone="warn">{t('instances.agent.central.tlsOff')}</Notice>
        ))}
      {value.way === 'ip' && <Notice tone="warn">{t('instances.agent.central.plainWarning')}</Notice>}
    </fieldset>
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
function AgentCodeCard({ agent, onClose }: { agent: AgentCode; onClose: () => void }) {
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
  const area = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);

  // The clipboard API exists on HTTPS or localhost only: elsewhere, the selected text is copied
  async function copy() {
    try {
      if (window.isSecureContext && 'clipboard' in navigator) await navigator.clipboard.writeText(text);
      else {
        area.current?.select();
        if (!document.execCommand('copy')) throw new Error('copy');
      }
      notify('success', t(binary ? 'instances.agent.copiedCommand' : 'instances.agent.copied'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      area.current?.select();
      notify('error', t('instances.agent.copyFailed'));
    }
  }

  return (
    <section>
      <p className="mb-3 rounded-md border border-ok/50 bg-ok/10 p-3 text-sm">
        {t('instances.agent.codeWarning', { time: formatDateTime(agent.expiresAt) })}
      </p>
      <div className="mb-3">
        <AgentSyncStatus hostId={agent.hostId} name={agent.name} expiresAt={agent.expiresAt} />
      </div>
      {choosing ? (
        <>
          <WayPicker way={way} onChange={setWay} />
          <RightsPicker way={way} rights={rights} onChange={setRights} />
        </>
      ) : (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="neutral">{t(`instances.agent.ways.${way}.title`)}</Badge>
          <span className="text-muted">{rightsSummary(t, effective, way)}</span>
          <Button variant="secondary" size="sm" onClick={() => setChoosing(true)}>
            {t('instances.agent.change')}
          </Button>
        </p>
      )}
      <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm">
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
      {binary && <p className="mb-3 text-xs text-muted">{t('instances.agent.binaryNote')}</p>}
      {binary && agent.fromContainer && (
        <div className="mb-3">
          <Notice>
            {t('instances.agent.stopContainer')} <code className="font-mono">docker compose down</code>
          </Notice>
        </div>
      )}
      {!binary && !choosing && (
        <div className="mb-3">
          <Notice>{t('instances.agent.dockerWarning')}</Notice>
        </div>
      )}
      <CentralPicker value={centralChoice} onChange={setCentralChoice} tls={tls} />
      {blocked ? (
        <p className="mb-3 text-sm text-muted">{t('instances.agent.central.noCommand')}</p>
      ) : (
        <div className="relative mb-3">
          <textarea
            ref={area}
            readOnly
            value={text}
            // Whole text shown: the command wraps (about 80 characters a line), the file is as long as it is
            rows={binary ? Math.ceil(text.length / 80) + 1 : text.split('\n').length + 1}
            aria-label={binary ? t('instances.agent.ways.binary.title') : 'docker-compose.yml'}
            onFocus={(e) => e.target.select()}
            className="field-sizing-content block w-full resize-y break-all rounded-md border border-border bg-bg0 px-3 py-2 pr-28 font-mono text-xs leading-relaxed"
          />
          <Button size="sm" className="absolute top-2 right-2" onClick={copy}>
            {copied ? t('instances.agent.copiedShort') : t('instances.agent.copyShort')}
          </Button>
        </div>
      )}
      <div className="mb-3 rounded-md border border-border bg-bg1 p-3 text-xs">
        <p className="mb-1 font-semibold">{t('instances.agent.later.title')}</p>
        <p className="mb-1 text-muted">{t(`instances.agent.later.${way}`)}</p>
        <code className="block font-mono">
          {binary
            ? 'sudo nano /etc/banviewr-agent/agent.env && sudo systemctl restart banviewr-agent'
            : 'nano docker-compose.yml && docker compose up -d'}
        </code>
      </div>
      <div className="flex gap-2">
        {!blocked && (
          <Button onClick={copy}>{t(binary ? 'instances.agent.copyCommand' : 'instances.agent.copy')}</Button>
        )}
        <Button variant="secondary" onClick={onClose}>
          {t('instances.agent.done')}
        </Button>
      </div>
    </section>
  );
}

// A new machine, or the agent of an instance already here (reinstalled, moved to the binary):
// then the code is made on that instance, which keeps its history and blocklists
function AgentForm({
  replace,
  onCreated,
  onCancel,
}: {
  replace: AgentHost | null;
  onCreated: (agent: AgentCode) => void;
  onCancel: () => void;
}) {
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
    <>
      <p className="mb-3 text-sm text-muted">{t('instances.agent.intro')}</p>
      <form onSubmit={submit}>
        <ErrorText>{create.error && conflictText(t, create.error, 'instances.conflict')}</ErrorText>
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
        <WayPicker way={way} onChange={setWay} />
        <RightsPicker way={way} rights={rights} onChange={setRights} />
        <div className="flex gap-2">
          <Button type="submit" disabled={create.isPending}>
            {t(replaced ? 'instances.agent.replaceCreate' : 'instances.agent.create')}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </>
  );
}

// Name and choices first, then the code and what to run, shown once in the same window
function AgentDialog({ open, replace, onClose }: { open: boolean; replace: AgentHost | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [agent, setAgent] = useState<AgentCode | null>(null);
  function close() {
    setAgent(null);
    onClose();
  }
  return (
    <Modal
      open={open}
      size={agent ? 'xl' : 'lg'}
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

function InstanceForm({ host, onDone }: { host: HostRow | null; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState(host?.name ?? '');
  const [socketPath, setSocketPath] = useState(host?.socketPath ?? '');
  const [dbPath, setDbPath] = useState(host?.dbPath ?? '');
  const [confPath, setConfPath] = useState(host?.confPath ?? '/etc/fail2ban');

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
    <form onSubmit={submit}>
      <ErrorText>{save.error && conflictText(t, save.error, 'instances.conflict')}</ErrorText>
      <TextField
        label={t('instances.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={64}
        required
      />
      {!isAgent && (
        <>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <TextField
              label={t('instances.socketPath')}
              hint={t('instances.socketHint')}
              value={socketPath}
              onChange={(e) => setSocketPath(e.target.value)}
              maxLength={512}
              pattern="/.+"
              title={t('instances.socketHint')}
              required
            />
            <TextField
              label={t('instances.dbPath')}
              hint={t('instances.dbHint')}
              value={dbPath}
              onChange={(e) => setDbPath(e.target.value)}
              maxLength={512}
              pattern="/.+"
              title={t('instances.dbHint')}
              required
            />
          </div>
          <TextField
            label={t('instances.confPath')}
            hint={t('instances.confHint')}
            value={confPath}
            onChange={(e) => setConfPath(e.target.value)}
            maxLength={512}
            pattern="/.+"
            title={t('instances.confHint')}
            required
          />
        </>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {t('common.save')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

function StatusBadge({ host }: { host: HostRow }) {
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

// Behind this server's version: one short warning; the command to run there only when the central
// cannot update it itself
function AgentUpdate({ agent }: { agent: NonNullable<HostRow['agent']> }) {
  const { t } = useTranslation();
  const version = useQuery(healthQuery).data?.version ?? '';
  const command = version && !agent.autoUpdate.allowed ? agentUpdateCommand(agent.runtime, version) : null;
  return (
    <>
      <Fact warn title={t('instances.agent.outdated', { version })}>
        {t('instances.agent.short.outdated', { version })}
      </Fact>
      {command && (
        <code
          className="basis-full select-all whitespace-pre-wrap break-all font-mono text-text"
          title={agent.runtime === 'binary' ? t('instances.agent.autoUpdate.hint') : undefined}
        >
          {command}
        </code>
      )}
    </>
  );
}

// One short fact of a line; its tooltip gives the long version
function Fact({
  title,
  warn = false,
  mono = false,
  children,
}: {
  title?: string;
  warn?: boolean;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={`rounded border px-1.5 py-0.5 ${mono ? 'font-mono' : ''} ${warn ? 'border-warn text-warn' : 'border-border text-muted'}`}
    >
      {children}
    </span>
  );
}

// A binary agent's updates in one word; the switch here, the permission there and the last
// outcome in its tooltip
function AutoUpdateFact({ agent }: { agent: NonNullable<HostRow['agent']> }) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const { enabled, allowed, checkedAt, updatedAt, updatedTo, error } = agent.autoUpdate;
  let state = 'off';
  if (!allowed) state = enabled ? 'notAllowed' : 'offThere';
  else if (enabled) state = 'on';
  const lines = [t(`instances.agent.autoUpdate.${state}`)];
  if (updatedAt && updatedTo) {
    lines.push(t('instances.agent.autoUpdate.done', { version: updatedTo, time: formatDateTime(updatedAt) }));
  }
  if (enabled && allowed && checkedAt) {
    lines.push(t('instances.agent.autoUpdate.checked', { time: formatDateTime(checkedAt) }));
  }
  if (error) lines.push(t('instances.agent.autoUpdate.failed', { error }));
  return (
    <Fact title={lines.join('\n')} warn={state === 'notAllowed' || error !== null}>
      {t(`instances.agent.short.auto.${state}`)}
    </Fact>
  );
}

// What the details column says for an agent instance: short facts on one line, warnings below
function AgentDetails({ agent }: { agent: NonNullable<HostRow['agent']> }) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  if (!agent.enrolled) {
    return (
      <div className={DETAILS}>
        <p>{t(agent.revoked ? 'instances.agent.revokedNote' : 'instances.agent.waiting')}</p>
        {agent.codeExpiresAt && <p>{t('instances.agent.codeUntil', { time: formatDateTime(agent.codeExpiresAt) })}</p>}
      </div>
    );
  }
  return (
    <div className={DETAILS}>
      {agent.runtime && (
        <Fact title={t(`instances.agent.runtime.${agent.runtime}`)}>{t(`instances.agent.short.${agent.runtime}`)}</Fact>
      )}
      <Fact
        title={t(agent.write ? 'instances.agent.detailsWrite' : 'instances.agent.details', {
          version: agent.version ?? '?',
        })}
      >
        {t(agent.write ? 'instances.agent.short.write' : 'instances.agent.short.readOnly')}
      </Fact>
      {agent.runtime === 'binary' && <AutoUpdateFact agent={agent} />}
      {/* Online goes without saying (the status says connected): only its absence is told */}
      {!agent.online && (
        <Fact warn title={t('instances.agent.lastSeen', { time: formatDateTime(agent.lastSeenAt) })}>
          {t('instances.agent.short.offline')}
        </Fact>
      )}
      {agent.codeExpiresAt && <p>{t('instances.agent.codeUntil', { time: formatDateTime(agent.codeExpiresAt) })}</p>}
      {agent.outdated && <AgentUpdate agent={agent} />}
    </div>
  );
}

// Facts side by side, wrapping only when the window is narrow: every row keeps the same low height
const DETAILS = 'flex min-h-8 flex-wrap items-center gap-1.5 text-xs text-muted';

// A row action as one icon, named by its tooltip; on: a switch in its on position (green frame)
function IconAction({
  icon,
  label,
  on = false,
  ...props
}: { icon: IconName; label: string; on?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <Button
      variant={on ? 'on' : 'secondary'}
      size="icon"
      aria-label={label}
      title={label}
      aria-pressed={on || undefined}
      {...props}
    >
      <NavIcon name={icon} />
    </Button>
  );
}

// An action that does not apply to this line: keeps the next icons in their column
const Slot = () => <span className="inline-block w-8 shrink-0" aria-hidden="true" />;

// What "Update now" can do on this agent, as the key of its tooltip
function updateNowState(agent: AgentHost['agent']) {
  if (!agent.online) return 'nowOffline';
  if (!agent.autoUpdate.allowed) return 'nowNotAllowed';
  return agent.outdated ? 'now' : 'nowUpToDate';
}

// The switch's tooltip: its position, what a click does, then the last check and update
function autoUpdateTitle(t: TFunction, state: AgentHost['agent']['autoUpdate']) {
  const lines = [
    t(state.enabled ? 'instances.agent.autoUpdate.switchOn' : 'instances.agent.autoUpdate.switchOff'),
    t(state.enabled ? 'instances.agent.autoUpdate.turnOff' : 'instances.agent.autoUpdate.turnOn'),
  ];
  if (!state.allowed) lines.push(t('instances.agent.autoUpdate.offThere'));
  return lines.join('\n');
}

function InstanceRow({
  host,
  isAdmin,
  onEdit,
  onDeleted,
  onReplace,
}: {
  host: HostRow;
  isAdmin: boolean;
  onEdit: () => void;
  onDeleted: () => void;
  onReplace: (host: AgentHost) => void;
}) {
  const { t } = useTranslation();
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
    if (linked) navigate({ to: '/instances', search: {}, replace: true });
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

  return (
    <tr>
      {/* Diagnose and main instance first, where the eye starts reading the line; the green star
          is the only mark of the main instance, for every role */}
      <td>
        <div className="flex gap-1.5">
          {isAdmin && <IconAction icon="live" label={t('diagnostics.button')} onClick={() => setDiagnosing(true)} />}
          {(isAdmin || host.primary) && (
            <IconAction
              icon="star"
              on={host.primary}
              label={t(host.primary ? 'instances.primaryHint' : 'instances.makePrimary')}
              onClick={() => makePrimary.mutate()}
              disabled={!isAdmin || host.primary || makePrimary.isPending}
            />
          )}
        </div>
        {(diagnosing || linked) && (
          <DiagnosticsModal hostId={host.id} name={host.name} jailsFirst={linked} onClose={closeDiagnostics} />
        )}
      </td>
      <td>
        <span className="font-medium">{host.name}</span>{' '}
        <Badge tone={host.mode === 'agent' ? 'neutral' : 'ok'}>
          {host.agent?.version
            ? t('instances.agent.short.version', { version: host.agent.version })
            : t(`instances.place.${placeOf(host)}`)}
        </Badge>
      </td>
      <td>
        <StatusBadge host={host} />
      </td>
      <td>
        {host.agent ? (
          <AgentDetails agent={host.agent} />
        ) : (
          <div className={DETAILS}>
            <Fact mono title={t('instances.socketPath')}>
              {host.socketPath}
            </Fact>
            <Fact mono title={t('instances.dbPath')}>
              {host.dbPath}
            </Fact>
            <Fact mono title={t('instances.confPath')}>
              {host.confPath}
            </Fact>
          </div>
        )}
      </td>
      <td>
        {isAdmin && (
          // One icon per action, always at the same place on every line (an empty slot when it does
          // not apply), as GpuViewR does: the columns of icons line up down the table
          <div className="flex justify-end gap-1.5">
            {isAgentHost(host) && host.agent.runtime === 'binary' ? (
              <>
                <IconAction
                  icon="download"
                  label={t(`instances.agent.autoUpdate.${updateNowState(host.agent)}`)}
                  onClick={() => updateNow.mutate()}
                  disabled={updateNowState(host.agent) !== 'now' || updateNow.isPending}
                />
                <IconAction
                  icon="autoUpdate"
                  on={host.agent.autoUpdate.enabled}
                  label={autoUpdateTitle(t, host.agent.autoUpdate)}
                  onClick={() => autoUpdate.mutate(!host.agent.autoUpdate.enabled)}
                  disabled={autoUpdate.isPending}
                />
              </>
            ) : (
              <>
                <Slot />
                <Slot />
              </>
            )}
            {isAgentHost(host) ? (
              <>
                <IconAction
                  icon="replace"
                  label={t(host.agent.runtime === 'container' ? 'instances.agent.toBinary' : 'instances.agent.newCode')}
                  onClick={() => onReplace(host)}
                />
                <ConfirmButton
                  size="icon"
                  aria-label={t('instances.agent.revoke')}
                  title={t('instances.agent.revoke')}
                  confirmLabel={t('instances.agent.revokeConfirm')}
                  onConfirm={() => revoke.mutate()}
                  disabled={revoke.isPending || !(host.agent.enrolled || host.agent.codeExpiresAt)}
                >
                  <NavIcon name="power" />
                </ConfirmButton>
              </>
            ) : (
              <>
                <Slot />
                <Slot />
              </>
            )}
            <IconAction icon="edit" label={t('instances.edit')} onClick={onEdit} />
            <ConfirmButton
              size="icon"
              aria-label={t('common.delete')}
              title={t('common.delete')}
              confirmLabel={t('common.confirm')}
              onConfirm={() => remove.mutate()}
              disabled={remove.isPending}
            >
              <NavIcon name="trash" />
            </ConfirmButton>
          </div>
        )}
      </td>
    </tr>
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

  return (
    <div className="page space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">{t('instances.title')}</h1>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <>
              <Button size="sm" onClick={() => setEditing('new')}>
                {t('instances.newButton')}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setAgentFor('new')}>
                {t('instances.agentButton')}
              </Button>
            </>
          )}
          <Button variant="secondary" size="sm" onClick={() => hosts.refetch()} disabled={hosts.isFetching}>
            {t('common.refresh')}
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted">{t('instances.intro')}</p>
      <DetectionCard />
      {isAdmin && <EmbeddedCard />}
      <QueryStatus query={hosts} />
      {hosts.data && (
        <Table columns={['', t('instances.name'), t('instances.status'), t('instances.paths'), '']}>
          {hosts.data.hosts.map((host) => (
            <InstanceRow
              key={host.id}
              host={host}
              isAdmin={isAdmin}
              onEdit={() => setEditing(host)}
              onDeleted={() => setEditing((current) => (current !== 'new' && current?.id === host.id ? null : current))}
              onReplace={setAgentFor}
            />
          ))}
        </Table>
      )}
      {isAdmin && (
        <>
          <Modal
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
