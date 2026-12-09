import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import {
  type ConfigTemplate,
  configTemplate,
  templateCreateBody,
  templateHostsBody,
  templatePullBody,
  templatePushResult,
  templateUpdateBody,
} from '../../shared/config.ts';
import { audited } from '../audit.ts';
import { checkConfigContent } from '../connectors/configFiles.ts';
import { getHost } from '../db/queries.ts';
import { configTemplateHosts, configTemplates } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { ADMIN_SESSION, ok } from '../http.ts';
import { callerLabel } from '../jailOps.ts';

// The config library: jail.d and filter.d files kept here, each linked to the instances that should
// hold it. Nothing goes out by itself: the page shows where a copy differs, an admin pushes it (each
// push tested, reloaded and rolled back on the instance, as in the editor). Admins in a session only.
const READ = { ...ADMIN_SESSION, rateLimit: { max: 30, timeWindow: '1 minute' } };
const WRITE = { ...READ, recentAuth: true };
const PUSH = { ...WRITE, changesFail2ban: true, rateLimit: { max: 10, timeWindow: '1 minute' } };
const idParams = z.object({ id: z.coerce.number().int().positive() });

// Line ends and trailing blanks do not make a copy differ
const same = (a: string, b: string) => a.replaceAll('\r\n', '\n').trimEnd() === b.replaceAll('\r\n', '\n').trimEnd();

export const configLibraryRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const connector = (hostId: number) => app.connect(getHost(db, hostId));
  const row = (id: number) => {
    const found = db.select().from(configTemplates).where(eq(configTemplates.id, id)).get();
    if (!found) throw new AppError('NOT_FOUND', 'Template not found');
    return found;
  };
  const linked = (id: number) =>
    db
      .select({ hostId: configTemplateHosts.hostId })
      .from(configTemplateHosts)
      .where(eq(configTemplateHosts.templateId, id))
      .all()
      .map((l) => l.hostId);
  // Unknown instances refused before anything is stored
  const link = (id: number, hostIds: number[]) => {
    for (const hostId of hostIds) getHost(db, hostId);
    db.delete(configTemplateHosts).where(eq(configTemplateHosts.templateId, id)).run();
    if (hostIds.length) {
      db.insert(configTemplateHosts)
        .values([...new Set(hostIds)].map((hostId) => ({ templateId: id, hostId })))
        .run();
    }
  };

  // How each linked instance's copy compares, asked in parallel; a silent one is unreachable
  async function withStates(t: typeof configTemplates.$inferSelect): Promise<ConfigTemplate> {
    const states = await Promise.all(
      linked(t.id).map(async (hostId) => {
        try {
          const c = connector(hostId);
          const { files } = await c.configFiles();
          if (!files.some((f) => f.dir === t.dir && f.name === t.name)) {
            return { hostId, state: 'missing' as const, error: null };
          }
          const there = await c.readConfigFile(t.dir, t.name);
          return { hostId, state: same(there, t.content) ? ('same' as const) : ('differs' as const), error: null };
        } catch (err) {
          return { hostId, state: 'unreachable' as const, error: err instanceof Error ? err.message : 'Error' };
        }
      }),
    );
    const { createdAt: _, updatedAt, ...rest } = t;
    return { ...rest, updatedAt: updatedAt.toISOString(), hosts: states };
  }

  app.get(
    '/config/templates',
    { config: READ, schema: { response: { 200: okResponse({ templates: z.array(configTemplate) }) } } },
    async () => {
      const all = db.select().from(configTemplates).orderBy(configTemplates.dir, configTemplates.name).all();
      return ok({ templates: await Promise.all(all.map(withStates)) });
    },
  );

  // From an instance's file: its content, that instance linked
  app.post(
    '/config/templates',
    {
      config: WRITE,
      schema: { body: templateCreateBody, response: { 200: okResponse({ template: configTemplate }) } },
    },
    async (req) => {
      const { hostId, dir, name } = req.body.from;
      const local = name.replace(/\.conf$/, '.local');
      if (
        db
          .select()
          .from(configTemplates)
          .where(and(eq(configTemplates.dir, dir), eq(configTemplates.name, local)))
          .get()
      ) {
        throw new AppError('CONFLICT', `${dir}/${local} is already in the library`);
      }
      const content = await connector(hostId).readConfigFile(dir, name);
      // Only what the editor could write: a template with a masked secret or a root command never goes out
      checkConfigContent(dir, content);
      const created = await audited(
        db,
        req,
        { action: 'library.create', hostId, target: `${dir}/${local}` },
        async () => {
          const t = db.insert(configTemplates).values({ dir, name: local, content }).returning().get();
          link(t.id, [hostId]);
          return t;
        },
      );
      return ok({ template: await withStates(created) });
    },
  );

  app.put(
    '/config/templates/:id',
    {
      config: WRITE,
      schema: {
        params: idParams,
        body: templateUpdateBody,
        response: { 200: okResponse({ template: configTemplate }) },
      },
    },
    async (req) => {
      const t = row(req.params.id);
      const { content, hostIds } = req.body;
      checkConfigContent(t.dir, content);
      await audited(
        db,
        req,
        { action: 'library.update', target: `${t.dir}/${t.name}`, detail: `${hostIds.length} instances` },
        async () => {
          db.update(configTemplates).set({ content, updatedAt: new Date() }).where(eq(configTemplates.id, t.id)).run();
          link(t.id, hostIds);
        },
      );
      return ok({ template: await withStates(row(t.id)) });
    },
  );

  // Takes an instance's copy as the new content: when the change made there is the one to keep
  app.post(
    '/config/templates/:id/pull',
    {
      config: WRITE,
      schema: { params: idParams, body: templatePullBody, response: { 200: okResponse({ template: configTemplate }) } },
    },
    async (req) => {
      const t = row(req.params.id);
      const { hostId } = req.body;
      const content = await connector(hostId).readConfigFile(t.dir, t.name);
      checkConfigContent(t.dir, content);
      await audited(db, req, { action: 'library.pull', hostId, target: `${t.dir}/${t.name}` }, async () => {
        db.update(configTemplates).set({ content, updatedAt: new Date() }).where(eq(configTemplates.id, t.id)).run();
      });
      return ok({ template: await withStates(row(t.id)) });
    },
  );

  // Written to these linked instances, each answering on its own
  app.post(
    '/config/templates/:id/push',
    {
      config: PUSH,
      schema: { params: idParams, body: templateHostsBody, response: { 200: okResponse(templatePushResult.shape) } },
    },
    async (req) => {
      const t = row(req.params.id);
      const links = new Set(linked(t.id));
      const by = callerLabel(req);
      const results = await Promise.all(
        req.body.hostIds.map(async (hostId) => {
          try {
            if (!links.has(hostId)) throw new AppError('VALIDATION', 'This instance is not linked to the template');
            await audited(db, req, { action: 'library.push', hostId, target: `${t.dir}/${t.name}` }, () =>
              connector(hostId).writeConfigFile(t.dir, t.name, t.content, by),
            );
            return { hostId, ok: true, code: null, error: null };
          } catch (err) {
            const known = err instanceof AppError;
            if (!known) app.log.warn({ hostId, err }, 'Library push failed on one instance');
            return {
              hostId,
              ok: false,
              code: known ? err.code : 'INTERNAL',
              error: known ? err.message : 'Unexpected error',
            };
          }
        }),
      );
      return ok({ results });
    },
  );

  // The template only: the files written on the instances stay there
  app.delete(
    '/config/templates/:id',
    { config: WRITE, schema: { params: idParams, response: { 200: okResponse() } } },
    async (req) => {
      const t = row(req.params.id);
      await audited(db, req, { action: 'library.delete', target: `${t.dir}/${t.name}` }, async () => {
        db.delete(configTemplates).where(eq(configTemplates.id, t.id)).run();
      });
      return ok();
    },
  );
};
