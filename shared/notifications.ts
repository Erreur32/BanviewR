import { z } from 'zod';
import { isTimeZone } from './auth.ts';
import { jailName } from './fail2ban.ts';

export const webhookKind = z.enum(['generic', 'discord', 'telegram', 'mqtt']);
export type WebhookKind = z.infer<typeof webhookKind>;

const httpUrl = z.url({ protocol: /^https?$/ }).max(2048);
const TELEGRAM_TOKEN = /^\d{5,}:[\w-]{30,}$/;
const TELEGRAM_CHAT = /^(-?\d{1,20}|@\w{5,32})$/;

// mqtt://user:password@broker:1883/topic or mqtts://: a host, a topic without wildcards,
// and a password only with a username (MQTT 3.1.1)
function mqttProblem(target: string) {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return 'Must be an mqtt:// or mqtts:// URL';
  }
  if (!['mqtt:', 'mqtts:'].includes(url.protocol) || !url.hostname) return 'Must be an mqtt:// or mqtts:// URL';
  const topic = decodeURIComponent(url.pathname.slice(1));
  // A raw # or ? would be read as a URL fragment or query and cut from the topic
  if (!topic || /[+#?]/.test(topic) || /[#?]/.test(target)) return 'The path must be a topic, without +, # or ?';
  if (url.password && !url.username) return 'A password needs a username';
  return null;
}

// Minutes after midnight, in the channel's time zone
const minuteOfDay = z.number().int().min(0).max(1439);

// Which bans and when: empty jails means every jail; no hours means at any time. The hours can
// cross midnight (22:00 to 07:00). The time zone is an IANA name, the admin's own by default.
export const webhookFilters = z.object({
  jails: z.array(jailName).max(100).default([]),
  activeFrom: minuteOfDay.nullable().default(null),
  activeTo: minuteOfDay.nullable().default(null),
  timezone: z.string().max(64).refine(isTimeZone, 'Unknown time zone').default('UTC'),
});
type Filters = { activeFrom?: number | null; activeTo?: number | null };
const checkHours = (w: Filters, ctx: z.RefinementCtx) => {
  if ((w.activeFrom === null) !== (w.activeTo === null)) {
    ctx.addIssue({ code: 'custom', path: ['activeTo'], message: 'Give both hours, or neither' });
  } else if (w.activeFrom !== null && w.activeFrom !== undefined && w.activeFrom === w.activeTo) {
    ctx.addIssue({ code: 'custom', path: ['activeTo'], message: 'The hours must differ' });
  }
};

// target: the URL for generic, Discord and MQTT, the bot token for Telegram. Never sent back by the API.
// signed: generic webhooks only, the secret is made by the server and shown once
export const webhookBody = z
  .object({
    ...webhookFilters.shape,
    signed: z.boolean().default(false),
    name: z.string().trim().min(1).max(64),
    kind: webhookKind,
    target: z.string().trim().min(1).max(2048),
    chatId: z.string().trim().max(40).nullable().default(null),
    enabled: z.boolean().default(true),
    onBans: z.boolean().default(true),
    onActions: z.boolean().default(false),
  })
  .superRefine((w, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    checkHours(w, ctx);
    if (w.signed && w.kind !== 'generic') fail('signed', 'Only generic webhooks are signed');
    if (w.kind === 'telegram') {
      if (!TELEGRAM_TOKEN.test(w.target)) fail('target', 'Invalid Telegram bot token');
      if (!w.chatId || !TELEGRAM_CHAT.test(w.chatId)) fail('chatId', 'Invalid Telegram chat id');
    } else if (w.kind === 'mqtt') {
      const problem = mqttProblem(w.target);
      if (problem) fail('target', problem);
    } else if (!httpUrl.safeParse(w.target).success) {
      fail('target', 'Must be an http or https URL');
    }
  });
export type WebhookBody = z.input<typeof webhookBody>;

// To change the destination, delete and recreate: the secret part is never edited in place
// signed false removes the secret; a new one comes from POST /webhooks/:id/secret
export const webhookPatch = z
  .object({
    name: z.string().trim().min(1).max(64).optional(),
    enabled: z.boolean().optional(),
    onBans: z.boolean().optional(),
    onActions: z.boolean().optional(),
    jails: webhookFilters.shape.jails.removeDefault().optional(),
    activeFrom: minuteOfDay.nullable().optional(),
    activeTo: minuteOfDay.nullable().optional(),
    timezone: webhookFilters.shape.timezone.removeDefault().optional(),
    signed: z.literal(false).optional(),
  })
  .superRefine((w, ctx) => {
    // Hours change together
    if ((w.activeFrom === undefined) !== (w.activeTo === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['activeTo'], message: 'Give both hours, or neither' });
    } else if (w.activeFrom !== undefined) checkHours(w, ctx);
  });

export const webhookRow = z.object({
  id: z.number(),
  name: z.string(),
  kind: webhookKind,
  // Where it goes, without the secret part: the URL origin, or the Telegram chat
  destination: z.string(),
  enabled: z.boolean(),
  onBans: z.boolean(),
  onActions: z.boolean(),
  jails: z.array(z.string()),
  activeFrom: z.number().nullable(),
  activeTo: z.number().nullable(),
  timezone: z.string(),
  // A secret is set: each request carries X-BanviewR-Signature. The secret itself never comes back.
  signed: z.boolean(),
  createdAt: z.string(),
  lastSentAt: z.string().nullable(),
  // null: never sent, '': last send worked, otherwise why it failed
  lastError: z.string().nullable(),
});
export type WebhookRow = z.infer<typeof webhookRow>;

// The secret appears in this answer only (creation with signed, or a new secret)
export const webhookSecretResult = z.object({ webhook: webhookRow, secret: z.string().nullable() });
