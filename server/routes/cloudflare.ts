import { randomBytes } from 'node:crypto';
import { count, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import {
  cloudflareBody,
  cloudflareEntry,
  cloudflarePatch,
  cloudflareRow,
  cloudflareUnblockBody,
} from '../../shared/cloudflare.ts';
import { audit, audited } from '../audit.ts';
import { ensureList } from '../cloudflareApi.ts';
import { inTurn, syncTarget, testTarget, withdrawTarget } from '../cloudflareSync.ts';
import { readOnlyRefusal } from '../connectors/readOnly.ts';
import { toIso } from '../dates.ts';
import { getHost } from '../db/queries.ts';
import { cloudflareEntries, cloudflareTargets } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { ADMIN_SESSION, idParams, ok } from '../http.ts';
import { changeBan } from '../jailOps.ts';

type Target = typeof cloudflareTargets.$inferSelect;
const CHANGE = { ...ADMIN_SESSION, rateLimit: { max: 20, timeWindow: '1 minute' } };

// A signed-in admin only, as for the notifications: this decides where banned addresses are sent
export const cloudflareRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const getTarget = (id: number) => {
    const target = db.select().from(cloudflareTargets).where(eq(cloudflareTargets.id, id)).get();
    if (!target) throw new AppError('NOT_FOUND', 'Cloudflare connection not found');
    return target;
  };
  const writable = () => {
    if (app.readOnly) throw readOnlyRefusal();
  };
  // The token stays out
  const toRow = ({ token: _token, listId: _listId, tag: _tag, checkedAt: _at, createdAt: _made, ...row }: Target) => ({
    ...row,
    lastSyncAt: toIso(row.lastSyncAt),
    blocked:
      db.select({ n: count() }).from(cloudflareEntries).where(eq(cloudflareEntries.targetId, row.id)).get()?.n ?? 0,
  });
  const rowResponse = okResponse({ target: cloudflareRow });

  app.get(
    '/cloudflare',
    { config: ADMIN_SESSION, schema: { response: { 200: okResponse({ targets: z.array(cloudflareRow) }) } } },
    () => ok({ targets: db.select().from(cloudflareTargets).orderBy(desc(cloudflareTargets.id)).all().map(toRow) }),
  );

  // Checks the token and finds or makes the list; sends no ban: created disabled
  app.post(
    '/cloudflare',
    { config: CHANGE, schema: { body: cloudflareBody, response: { 200: rowResponse } } },
    async (req) => {
      writable();
      const { body } = req;
      const target = await audited(db, req, { action: 'cloudflare.create', target: body.name }, async () => {
        const listId =
          body.method === 'list' ? await inTurn(() => ensureList(body.token, body.scopeId, body.listName)) : null;
        const tag = `BanviewR#${randomBytes(4).toString('hex')}`;
        return db
          .insert(cloudflareTargets)
          .values({ ...body, listId, tag })
          .returning()
          .get();
      });
      return ok({ target: toRow(target) });
    },
  );

  app.patch(
    '/cloudflare/:id',
    { config: CHANGE, schema: { params: idParams, body: cloudflarePatch, response: { 200: rowResponse } } },
    async (req) => {
      writable();
      const current = getTarget(req.params.id);
      const { id } = current;
      const { token } = req.body;
      // The names of what changed, never the token
      const detail = Object.entries(req.body)
        .map(([key, value]) => (key === 'enabled' ? `enabled=${value}` : key))
        .join(',');
      const entry = { action: 'cloudflare.update', target: req.body.name ?? current.name, detail };
      const target = await audited(db, req, entry, async () => {
        // Tried first: a wrong one (a password the browser filled in) would replace the one that works
        if (token) await testTarget({ ...current, token });
        getTarget(id); // may have been removed meanwhile
        return db
          .update(cloudflareTargets)
          .set({ ...req.body, checkedAt: null })
          .where(eq(cloudflareTargets.id, id))
          .returning()
          .get();
      });
      // A jail taken off: its blocks go without another question
      if (target.enabled) void syncTarget(app, id, req.body.sources !== undefined).catch(() => {});
      return ok({ target: toRow(target) });
    },
  );

  // Takes back what BanviewR blocked there first; keep=1 leaves it (a token already revoked)
  app.delete(
    '/cloudflare/:id',
    {
      config: CHANGE,
      schema: {
        params: idParams,
        querystring: z.object({ keep: z.enum(['1']).optional() }),
        response: { 200: okResponse() },
      },
    },
    async (req) => {
      writable();
      const target = getTarget(req.params.id);
      const keep = req.query.keep === '1';
      await audited(
        db,
        req,
        { action: 'cloudflare.delete', target: target.name, detail: keep ? 'blocks kept' : undefined },
        async () => {
          // Off first, so no round sends them again behind
          db.update(cloudflareTargets).set({ enabled: false }).where(eq(cloudflareTargets.id, target.id)).run();
          if (!keep) await withdrawTarget(target);
          db.delete(cloudflareTargets).where(eq(cloudflareTargets.id, target.id)).run();
        },
      );
      return ok();
    },
  );

  app.post(
    '/cloudflare/:id/test',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 6, timeWindow: '1 minute' } },
      schema: { params: idParams, response: { 200: okResponse() } },
    },
    async (req) => {
      writable();
      const target = getTarget(req.params.id);
      await audited(db, req, { action: 'cloudflare.test', target: target.name }, () => testTarget(target));
      return ok();
    },
  );

  // confirm: removes the blocks held back because too many went at once
  app.post(
    '/cloudflare/:id/sync',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 6, timeWindow: '1 minute' } },
      schema: {
        params: idParams,
        body: z.object({ confirm: z.boolean().default(false) }),
        response: { 200: rowResponse },
      },
    },
    async (req) => {
      writable();
      const target = getTarget(req.params.id);
      if (!target.enabled) throw new AppError('CONFLICT', 'Turn it on first');
      if (req.body.confirm) audit(req, { action: 'cloudflare.confirm', ok: true, target: target.name });
      db.update(cloudflareTargets).set({ checkedAt: null }).where(eq(cloudflareTargets.id, target.id)).run();
      await syncTarget(app, target.id, req.body.confirm);
      return ok({ target: toRow(getTarget(target.id)) });
    },
  );

  app.get(
    '/cloudflare/:id/entries',
    {
      config: ADMIN_SESSION,
      schema: { params: idParams, response: { 200: okResponse({ entries: z.array(cloudflareEntry) }) } },
    },
    (req) => {
      const { id } = getTarget(req.params.id);
      const rows = db
        .select()
        .from(cloudflareEntries)
        .where(eq(cloudflareEntries.targetId, id))
        .orderBy(desc(cloudflareEntries.id))
        .all();
      return ok({
        entries: rows.map(({ entry, sources, createdAt }) => ({ entry, sources, sentAt: createdAt.toISOString() })),
      });
    },
  );

  // Unbanned in fail2ban, in each jail that sent it, then at Cloudflare: one without the other
  // would come back, or leave the visitor locked out
  app.post(
    '/cloudflare/:id/unblock',
    { config: CHANGE, schema: { params: idParams, body: cloudflareUnblockBody, response: { 200: okResponse() } } },
    async (req) => {
      writable();
      const target = getTarget(req.params.id);
      // A paused connection would leave the address blocked there
      if (!target.enabled) throw new AppError('CONFLICT', 'Turn it on first');
      const row = db
        .select()
        .from(cloudflareEntries)
        .where(eq(cloudflareEntries.targetId, target.id))
        .all()
        .find((e) => e.entry === req.body.entry);
      if (!row) throw new AppError('NOT_FOUND', 'Not blocked by BanviewR there');
      for (const { hostId, jail, ip } of row.sources) {
        await changeBan(db, req, app.connect(getHost(db, hostId)), 'unban', { hostId, jail, target: ip });
      }
      await syncTarget(app, target.id);
      const after = getTarget(target.id);
      if (after.state === 'error') throw new AppError('UNAVAILABLE', after.lastError ?? 'Cloudflare');
      return ok();
    },
  );
};
