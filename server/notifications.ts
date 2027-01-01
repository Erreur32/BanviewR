import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { LocalDetection } from '../shared/hosts.ts';
import type { Caller } from './audit.ts';
import type { Db } from './db/index.ts';
import { hosts, webhooks } from './db/schema.ts';
import type { Locate } from './geoip.ts';
import { LEGACY_MQTT, type MqttMessage, parseMqttUrl, publishAll } from './mqtt.ts';

type Webhook = typeof webhooks.$inferSelect;

const TIMEOUT_MS = 10_000;
// Lines in a chat message, then "and N more"
const MAX_LINES = 10;
const MAX_JSON_BANS = 100;
// An older ban is a catch-up (first import, restart), not news: no message storm
export const RECENT_S = 600;

export type NewBan = { ip: string; jail: string; bannedAt: number; bantime: number; failures: number };

export type Notice =
  | {
      event: 'bans';
      instance: string;
      bans: { ip: string; jail: string; bannedAt: string; bantime: number; failures: number; country: string | null }[];
    }
  | { event: 'action'; instance: string; action: string; target: string; jail: string | null; actor: string }
  | { event: 'embedded'; state: 'stopped'; reason: 'HOST_FAIL2BAN'; found: LocalDetection['reason'] }
  | {
      event: 'approval';
      instance: string;
      id: number;
      action: string;
      target: string | null;
      jail: string;
      actor: string;
    }
  | { event: 'firewall'; instance: string; state: 'aligned' | 'issues'; issues: string[] }
  | { event: 'jails'; instance: string; state: 'healthy' | 'issues'; issues: string[] }
  | { event: 'cloudflare'; target: string; state: 'ok' | 'held' | 'full' | 'waiting' | 'error'; detail: string }
  | { event: 'problem'; instance: string; state: 'issues' | 'resolved'; issues: string[] }
  | { event: 'test' };

const cloudflareText = ({ target, state, detail }: Extract<Notice, { event: 'cloudflare' }>) =>
  `BanviewR, Cloudflare ${target}: ${state === 'ok' ? 'bans sent again' : detail}. See its Cloudflare page.`;

const PROBLEM_TEXT: Record<string, string> = {
  offline: 'machine or fail2ban not answering for 5 minutes',
  bansMissing: 'bans missing from the firewall',
  firewallUnread: 'firewall not readable, bans cannot be checked',
  blocklist: 'blocklist in trouble',
  agentUpdate: 'agent update failed',
};

// "blocklist:spamhaus" reads "blocklist in trouble (spamhaus)"
function problemText({ instance, state, issues }: Extract<Notice, { event: 'problem' }>) {
  const list = issues.map((issue) => {
    const [kind = '', ...name] = issue.split(':');
    const what = PROBLEM_TEXT[kind] ?? kind;
    return name.length ? `${what} (${name.join(':')})` : what;
  });
  if (list.length > MAX_LINES) list.splice(MAX_LINES, list.length, `and ${issues.length - MAX_LINES} more`);
  return `BanviewR ${instance}: ${state === 'resolved' ? 'back to normal, was ' : ''}${list.join(', ')}`;
}

const firewallText = ({ instance, state, issues }: Extract<Notice, { event: 'firewall' }>) =>
  state === 'aligned'
    ? `BanviewR ${instance}: firewall aligned again`
    : `BanviewR ${instance}: firewall not aligned (${issues.join(', ')}). See its Firewall page.`;

function bansText(n: Extract<Notice, { event: 'bans' }>) {
  const lines = n.bans.slice(0, MAX_LINES).map((b) => `${b.ip}${b.country ? ` (${b.country})` : ''} in ${b.jail}`);
  if (n.bans.length > MAX_LINES) lines.push(`and ${n.bans.length - MAX_LINES} more`);
  return [`BanviewR ${n.instance}: ${n.bans.length} new ban(s)`, ...lines].join('\n');
}

function text(n: Notice) {
  if (n.event === 'test') return 'BanviewR: test notification';
  if (n.event === 'firewall') return firewallText(n);
  if (n.event === 'jails')
    return n.state === 'healthy'
      ? `BanviewR ${n.instance}: every jail sees its log again`
      : `BanviewR ${n.instance}: jails to check (${n.issues.join(', ')}). See Instances, Diagnostics.`;
  if (n.event === 'cloudflare') return cloudflareText(n);
  if (n.event === 'problem') return problemText(n);
  if (n.event === 'embedded')
    return `BanviewR: embedded fail2ban stopped, a fail2ban appeared on the machine (${n.found}). Never both at once.`;
  // The model's reason stays out of chat messages: it is text a page could have planted
  if (n.event === 'approval')
    return `BanviewR ${n.instance}: ${n.actor} asks to ${n.action} ${n.target ?? n.jail}${n.target ? ` in ${n.jail}` : ''}. Approve or refuse it in BanviewR (request #${n.id}).`;
  if (n.event === 'action')
    return `BanviewR ${n.instance}: ${n.actor} ${n.action} ${n.target}${n.jail ? ` in ${n.jail}` : ''}`;
  return bansText(n);
}

// The JSON event for generic webhooks and MQTT, bans capped
const jsonBody = (n: Notice) =>
  n.event === 'bans'
    ? { ...n, bans: n.bans.slice(0, MAX_JSON_BANS), more: Math.max(0, n.bans.length - MAX_JSON_BANS) }
    : n;

function request(w: Webhook, n: Notice) {
  switch (w.kind) {
    case 'discord':
      // Names come from users and fail2ban: they must not ping anyone
      return { url: w.target, body: { content: text(n), allowed_mentions: { parse: [] } } };
    case 'telegram':
      // Plain text, no parse_mode: nothing in the message is read as markup
      return {
        url: `https://api.telegram.org/bot${w.target}/sendMessage`,
        body: { chat_id: w.chatId, text: text(n), disable_web_page_preview: true },
      };
    default:
      return { url: w.target, body: jsonBody(n) };
  }
}

// Returns '' on success, else a short reason. The reason never holds the URL: it may carry a secret.
// Sends without keeping the outcome: '' when it went through, otherwise the error
export const deliver = (w: Webhook, n: Notice) => (w.kind === 'mqtt' ? sendMqtt(w, n) : post(w, n));

export async function send(db: Db, w: Webhook, n: Notice) {
  const error = await deliver(w, n);
  db.update(webhooks).set({ lastSentAt: new Date(), lastError: error }).where(eq(webhooks.id, w.id)).run();
  return error;
}

// The MQTT errors are written for this purpose: no URL, no credentials
const sendMqtt = (w: Webhook, n: Notice) => {
  const options = w.mqtt ?? LEGACY_MQTT;
  const { topic } = parseMqttUrl(w.target);
  const messages: MqttMessage[] = [{ topic, payload: JSON.stringify(jsonBody(n)), retain: options.retain }];
  if (options.discovery) messages.push(...discoveryMessages(w, topic, n));
  return publishAll(w.target, messages, options, TIMEOUT_MS).then(
    () => '',
    (err: Error) => err.message,
  );
};

// Home Assistant MQTT discovery: a "Last ban" sensor per channel, its state on <topic>/last_ban
// (retained, so it survives a Home Assistant restart), the ban's details as attributes. The
// config is sent with every message: retained and unchanged, the broker just keeps it.
export function discoveryMessages(w: Pick<Webhook, 'id' | 'name'>, topic: string, n: Notice): MqttMessage[] {
  const id = `banviewr_${w.id}`;
  const config = {
    name: 'Last ban',
    unique_id: `${id}_last_ban`,
    object_id: `${id}_last_ban`,
    state_topic: `${topic}/last_ban`,
    value_template: '{{ value_json.ip }}',
    json_attributes_topic: `${topic}/last_ban`,
    icon: 'mdi:shield-alert',
    device: { identifiers: [id], name: `BanviewR ${w.name}`, manufacturer: 'BanviewR' },
  };
  const messages: MqttMessage[] = [
    { topic: `homeassistant/sensor/${id}/last_ban/config`, payload: JSON.stringify(config), retain: true },
  ];
  const last = n.event === 'bans' ? n.bans[0] : undefined;
  if (n.event === 'bans' && last) {
    const state = { ...last, instance: n.instance, count: n.bans.length };
    messages.push({ topic: `${topic}/last_ban`, payload: JSON.stringify(state), retain: true });
  }
  return messages;
}

// What a receiver checks: HMAC-SHA256 of "<timestamp>.<body>" with the channel's secret, and a
// timestamp close to its own clock, so a message caught on the way cannot be sent again later
export function signature(secret: string, timestamp: number, body: string) {
  const signed = `${timestamp}.${body}`;
  return `sha256=${createHmac('sha256', secret).update(signed).digest('hex')}`;
}

function signedHeaders(w: Webhook, n: Notice, body: string): Record<string, string> {
  if (w.kind !== 'generic' || !w.secret) return {};
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    'x-banviewr-event': n.event,
    'x-banviewr-timestamp': String(timestamp),
    'x-banviewr-signature': signature(w.secret, timestamp, body),
  };
}

async function post(w: Webhook, n: Notice) {
  const { url, body } = request(w, n);
  const payload = JSON.stringify(body);
  let error = '';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'BanviewR', ...signedHeaders(w, n, payload) },
      body: payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    const cause = (err as { cause?: { code?: string } }).cause?.code;
    error = cause ?? (err instanceof Error && err.name === 'TimeoutError' ? 'Timeout' : 'Unreachable');
  }
  return error;
}

export const testNotice: Notice = { event: 'test' };

// The minute of the day in a time zone, 0 to 1439
export function minuteIn(timezone: string, now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return part('hour') * 60 + part('minute');
}

// Inside the channel's hours, which can cross midnight (from 22:00 to 07:00)
export function isActive(w: Pick<Webhook, 'activeFrom' | 'activeTo' | 'timezone'>, now = new Date()) {
  if (w.activeFrom === null || w.activeTo === null) return true;
  const minute = minuteIn(w.timezone, now);
  return w.activeFrom < w.activeTo
    ? minute >= w.activeFrom && minute < w.activeTo
    : minute >= w.activeFrom || minute < w.activeTo;
}

// The notice as this channel wants it: only its jails' bans, nothing about another jail.
// Events with no jail (embedded mode, blocklists, tests) always go.
export function forChannel(w: Pick<Webhook, 'jails'>, n: Notice): Notice | null {
  if (w.jails.length === 0) return n;
  if (n.event === 'bans') {
    const bans = n.bans.filter((b) => w.jails.includes(b.jail));
    return bans.length ? { ...n, bans } : null;
  }
  if ((n.event === 'action' || n.event === 'approval') && n.jail && !w.jails.includes(n.jail)) return null;
  return n;
}

// Fire and forget: a broken webhook never stops a sync or an action. Outside its hours a channel
// gets nothing; the bans stay in BanviewR's history.
function dispatch(db: Db, on: 'onBans' | 'onActions' | 'onProblems', n: Notice) {
  const targets = db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.enabled, true), eq(webhooks[on], true)))
    .all();
  const now = new Date();
  for (const w of targets) {
    const notice = isActive(w, now) ? forChannel(w, n) : null;
    if (notice) send(db, w, notice).catch(() => {});
  }
}

const instanceName = (db: Db, hostId: number) =>
  db.select({ name: hosts.name }).from(hosts).where(eq(hosts.id, hostId)).get()?.name ?? `#${hostId}`;

export function notifyBans(db: Db, locate: Locate, hostId: number, rows: NewBan[]) {
  const since = Math.floor(Date.now() / 1000) - RECENT_S;
  const recent = rows.filter((r) => r.bannedAt >= since);
  if (recent.length === 0) return;
  dispatch(db, 'onBans', {
    event: 'bans',
    instance: instanceName(db, hostId),
    bans: recent.map((b) => ({
      ip: b.ip,
      jail: b.jail,
      bannedAt: new Date(b.bannedAt * 1000).toISOString(),
      bantime: b.bantime,
      failures: b.failures,
      country: locate(b.ip)?.country ?? null,
    })),
  });
}

export function notifyAction(
  db: Db,
  caller: Caller,
  { hostId, action, target, jail }: { hostId: number; action: string; target: string; jail: string | null },
) {
  dispatch(db, 'onActions', {
    event: 'action',
    instance: instanceName(db, hostId),
    action,
    target,
    jail,
    actor: caller.principal?.name ?? 'system',
  });
}

// Sent with the manual actions: someone has to decide
export function notifyApproval(
  db: Db,
  row: { id: number; hostId: number; action: string; target: string | null; jail: string; tokenName: string },
) {
  dispatch(db, 'onActions', {
    event: 'approval',
    instance: instanceName(db, row.hostId),
    id: row.id,
    action: row.action,
    target: row.target,
    jail: row.jail,
    actor: row.tokenName,
  });
}

// Sent with the problems: the machine's firewall drifted, or came back in line
export function notifyFirewall(db: Db, hostId: number, state: 'aligned' | 'issues', issues: string[]) {
  dispatch(db, 'onProblems', { event: 'firewall', instance: instanceName(db, hostId), state, issues });
}

// Sent with the problems: a jail stopped seeing its log (blind filter, file gone, filter
// refused) or a package left a newer config next to the one kept; or all of it got fixed
export function notifyJails(db: Db, hostId: number, issues: string[]) {
  const state = issues.length > 0 ? 'issues' : 'healthy';
  dispatch(db, 'onProblems', { event: 'jails', instance: instanceName(db, hostId), state, issues });
}

// Sent with the problems: sending bans to Cloudflare stopped, needs a decision, or works again
export function notifyCloudflare(
  db: Db,
  target: string,
  state: 'ok' | 'held' | 'full' | 'waiting' | 'error',
  detail: string,
) {
  dispatch(db, 'onProblems', { event: 'cloudflare', target, state, detail });
}

// Sent with the problems: it is a change nobody asked for in the UI
export function notifyEmbeddedStop(db: Db, detection: LocalDetection) {
  dispatch(db, 'onProblems', { event: 'embedded', state: 'stopped', reason: 'HOST_FAIL2BAN', found: detection.reason });
}

// Sent with the problems: what appeared on an instance, or ended (problemWatch.ts)
export function notifyProblem(db: Db, hostId: number, state: 'issues' | 'resolved', issues: string[]) {
  dispatch(db, 'onProblems', { event: 'problem', instance: instanceName(db, hostId), state, issues });
}
