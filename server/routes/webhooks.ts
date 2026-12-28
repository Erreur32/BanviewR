import { randomBytes } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { webhookBody, webhookPatch, webhookRow, webhookSecretResult } from '../../shared/notifications.ts';
import { audit } from '../audit.ts';
import { toIso } from '../dates.ts';
import { webhooks } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { ADMIN_SESSION, idParams, ok } from '../http.ts';
import { LEGACY_MQTT } from '../mqtt.ts';
import { deliver, send, testNotice } from '../notifications.ts';

type Webhook = typeof webhooks.$inferSelect;

// Secrets stay out: the URL path and the bot token, or the MQTT credentials (the topic is shown)
function destination(w: Webhook) {
  if (w.kind === 'telegram') return `Telegram ${w.chatId}`;
  const url = new URL(w.target);
  return w.kind === 'mqtt' ? `${url.protocol}//${url.host}${url.pathname}` : url.origin;
}

const toRow = (w: Webhook) => ({
  id: w.id,
  name: w.name,
  kind: w.kind,
  destination: destination(w),
  enabled: w.enabled,
  onBans: w.onBans,
  onActions: w.onActions,
  onProblems: w.onProblems,
  jails: w.jails,
  activeFrom: w.activeFrom,
  activeTo: w.activeTo,
  timezone: w.timezone,
  signed: w.secret !== null,
  mqtt: w.kind === 'mqtt' ? (w.mqtt ?? LEGACY_MQTT) : null,
  createdAt: w.createdAt.toISOString(),
  lastSentAt: toIso(w.lastSentAt),
  lastError: w.lastError,
});

// 32 random bytes: the receiver checks each request with it
const newSecret = () => `bvrw_${randomBytes(32).toString('base64url')}`;

// A signed-in admin only: a leaked token must not be able to send ban data somewhere else
export const webhookRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const getWebhook = (id: number) => {
    const w = db.select().from(webhooks).where(eq(webhooks.id, id)).get();
    if (!w) throw new AppError('NOT_FOUND', 'Notification not found');
    return w;
  };
  const rowResponse = okResponse({ webhook: webhookRow });
  const secretResponse = okResponse(webhookSecretResult.shape);

  app.get(
    '/webhooks',
    { config: ADMIN_SESSION, schema: { response: { 200: okResponse({ webhooks: z.array(webhookRow) }) } } },
    async () => ok({ webhooks: db.select().from(webhooks).orderBy(desc(webhooks.id)).all().map(toRow) }),
  );

  app.post(
    '/webhooks',
    { config: ADMIN_SESSION, schema: { body: webhookBody, response: { 200: secretResponse } } },
    async (req) => {
      const { signed, ...fields } = req.body;
      const secret = signed ? newSecret() : null;
      const webhook = db
        .insert(webhooks)
        .values({ ...fields, secret })
        .returning()
        .get();
      audit(req, { action: 'webhook.create', ok: true, target: webhook.name, detail: destination(webhook) });
      return ok({ webhook: toRow(webhook), secret });
    },
  );

  app.patch(
    '/webhooks/:id',
    { config: ADMIN_SESSION, schema: { params: idParams, body: webhookPatch, response: { 200: rowResponse } } },
    async (req) => {
      const current = getWebhook(req.params.id);
      if (req.body.mqtt && current.kind !== 'mqtt') throw new AppError('VALIDATION', 'MQTT options are for MQTT only');
      const { signed, ...fields } = req.body;
      const changes = signed === false ? { ...fields, secret: null } : fields;
      const webhook = db.update(webhooks).set(changes).where(eq(webhooks.id, req.params.id)).returning().get();
      audit(req, { action: 'webhook.update', ok: true, target: webhook.name, detail: Object.keys(req.body).join(',') });
      return ok({ webhook: toRow(webhook) });
    },
  );

  app.delete(
    '/webhooks/:id',
    { config: ADMIN_SESSION, schema: { params: idParams, response: { 200: okResponse() } } },
    async (req) => {
      const webhook = getWebhook(req.params.id);
      db.delete(webhooks).where(eq(webhooks.id, webhook.id)).run();
      audit(req, { action: 'webhook.delete', ok: true, target: webhook.name });
      return ok();
    },
  );

  // A new secret, shown in this answer only; the old one stops working at once
  app.post(
    '/webhooks/:id/secret',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { params: idParams, response: { 200: secretResponse } },
    },
    async (req) => {
      const current = getWebhook(req.params.id);
      if (current.kind !== 'generic') throw new AppError('VALIDATION', 'Only generic webhooks are signed');
      const secret = newSecret();
      const webhook = db.update(webhooks).set({ secret }).where(eq(webhooks.id, current.id)).returning().get();
      audit(req, { action: 'webhook.secret', ok: true, target: webhook.name });
      return ok({ webhook: toRow(webhook), secret });
    },
  );

  // The form's settings tried before saving: nothing is stored. No signing key, no retained
  // message nor Home Assistant entity for a channel that may never exist.
  app.post(
    '/webhooks/test',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { body: webhookBody, response: { 200: okResponse() } },
    },
    async (req) => {
      const { signed: _signed, mqtt, ...fields } = req.body;
      const draft = {
        ...fields,
        id: 0,
        secret: null,
        mqtt: mqtt && { ...mqtt, retain: false, discovery: false },
        createdAt: new Date(),
        lastSentAt: null,
        lastError: null,
      };
      const error = await deliver(draft, testNotice);
      audit(req, { action: 'webhook.test', ok: error === '', target: fields.name, detail: error || undefined });
      if (error) throw new AppError('UNAVAILABLE', `Sending failed: ${error}`);
      return ok();
    },
  );

  // Sends a sample message now, whatever the event switches, and says whether it went through
  app.post(
    '/webhooks/:id/test',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { params: idParams, response: { 200: rowResponse } },
    },
    async (req) => {
      const error = await send(db, getWebhook(req.params.id), testNotice);
      const webhook = getWebhook(req.params.id);
      audit(req, { action: 'webhook.test', ok: error === '', target: webhook.name, detail: error || undefined });
      if (error) throw new AppError('UNAVAILABLE', `Sending failed: ${error}`);
      return ok({ webhook: toRow(webhook) });
    },
  );
};
