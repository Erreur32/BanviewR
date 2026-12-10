import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import {
  type ConfigTemplate,
  configTemplate,
  HOST_FILE,
  hostActionsBody,
  hostGroup,
  hostGroupBody,
  type MachineProfile,
  machineEntry,
  templateCreateBody,
  templateHostsBody,
  templatePullBody,
  templatePushResult,
  templateUpdateBody,
} from '../../shared/config.ts';
import { audited } from '../audit.ts';
import { checkConfigContent } from '../connectors/configFiles.ts';
import { OVERRIDES_FILE } from '../connectors/jailConfig.ts';
import { getHost, listHosts } from '../db/queries.ts';
import {
  configTemplateGroups,
  configTemplateHosts,
  configTemplates,
  hostGroupMembers,
  hostGroups,
} from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { storedAlignment } from '../firewallWatch.ts';
import { ADMIN_SESSION, ok } from '../http.ts';
import { callerLabel } from '../jailOps.ts';
import { forgetDryRuns, hostState, instanceReader, machineProblems, templateLinks } from '../library.ts';

// The config library: jail.d and filter.d files kept here, each linked to the instances that should
// hold it. Nothing goes out by itself: the page shows where a copy differs, an admin pushes it (each
// push tested, reloaded and rolled back on the instance, as in the editor). Admins in a session only.
const READ = { ...ADMIN_SESSION, rateLimit: { max: 30, timeWindow: '1 minute' } };
const WRITE = { ...READ, recentAuth: true };
const PUSH = { ...WRITE, changesFail2ban: true, rateLimit: { max: 10, timeWindow: '1 minute' } };
const idParams = z.object({ id: z.coerce.number().int().positive() });
const hostParams = z.object({ hostId: z.coerce.number().int().positive() });
// Each machine's own: never a template
const MACHINE_FILES = new Set([HOST_FILE, OVERRIDES_FILE]);

export const configLibraryRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const connector = (hostId: number) => app.connect(getHost(db, hostId));
  const row = (id: number) => {
    const found = db.select().from(configTemplates).where(eq(configTemplates.id, id)).get();
    if (!found) throw new AppError('NOT_FOUND', 'Template not found');
    return found;
  };
  // Unknown instances or groups refused before anything is stored
  const link = (id: number, hostIds: number[], groupIds: number[]) => {
    for (const hostId of hostIds) getHost(db, hostId);
    for (const groupId of groupIds) group(groupId);
    db.delete(configTemplateHosts).where(eq(configTemplateHosts.templateId, id)).run();
    db.delete(configTemplateGroups).where(eq(configTemplateGroups.templateId, id)).run();
    if (hostIds.length) {
      db.insert(configTemplateHosts)
        .values([...new Set(hostIds)].map((hostId) => ({ templateId: id, hostId })))
        .run();
    }
    if (groupIds.length) {
      db.insert(configTemplateGroups)
        .values([...new Set(groupIds)].map((groupId) => ({ templateId: id, groupId })))
        .run();
    }
  };
  const group = (id: number) => {
    const found = db.select().from(hostGroups).where(eq(hostGroups.id, id)).get();
    if (!found) throw new AppError('NOT_FOUND', 'Group not found');
    return found;
  };
  const members = (id: number) =>
    db
      .select({ hostId: hostGroupMembers.hostId })
      .from(hostGroupMembers)
      .where(eq(hostGroupMembers.groupId, id))
      .all()
      .map((m) => m.hostId);
  const setMembers = (id: number, hostIds: number[]) => {
    for (const hostId of hostIds) getHost(db, hostId);
    db.delete(hostGroupMembers).where(eq(hostGroupMembers.groupId, id)).run();
    if (hostIds.length) {
      db.insert(hostGroupMembers)
        .values([...new Set(hostIds)].map((hostId) => ({ groupId: id, hostId })))
        .run();
    }
  };
  const nameTaken = (name: string, except?: number) =>
    db
      .select()
      .from(hostGroups)
      .all()
      .some((g) => g.id !== except && g.name.toLowerCase() === name.toLowerCase());

  // How each instance the template reaches compares, asked in parallel; a silent one is unreachable
  async function withStates(
    t: typeof configTemplates.$inferSelect,
    read = instanceReader(connector),
  ): Promise<ConfigTemplate> {
    const links = templateLinks(db, t.id);
    const states = await Promise.all(links.all.map((hostId) => hostState(read, t, hostId)));
    const { createdAt: _, updatedAt, ...rest } = t;
    return {
      ...rest,
      updatedAt: updatedAt.toISOString(),
      hostIds: links.hostIds,
      groupIds: links.groupIds,
      hosts: states,
    };
  }

  app.get(
    '/config/templates',
    { config: READ, schema: { response: { 200: okResponse({ templates: z.array(configTemplate) }) } } },
    async () => {
      const all = db.select().from(configTemplates).orderBy(configTemplates.dir, configTemplates.name).all();
      const read = instanceReader(connector);
      return ok({ templates: await Promise.all(all.map((t) => withStates(t, read))) });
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
      if (MACHINE_FILES.has(local)) {
        throw new AppError('VALIDATION', `${local} belongs to its machine: it cannot go in the library`);
      }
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
          link(t.id, [hostId], []);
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
      const { content, hostIds, groupIds } = req.body;
      checkConfigContent(t.dir, content);
      await audited(
        db,
        req,
        {
          action: 'library.update',
          target: `${t.dir}/${t.name}`,
          detail: `${hostIds.length} instances, ${groupIds.length} groups`,
        },
        async () => {
          db.update(configTemplates).set({ content, updatedAt: new Date() }).where(eq(configTemplates.id, t.id)).run();
          link(t.id, hostIds, groupIds);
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
      const links = new Set(templateLinks(db, t.id).all);
      const by = callerLabel(req);
      const results = await Promise.all(
        req.body.hostIds.map(async (hostId) => {
          try {
            if (!links.has(hostId)) throw new AppError('VALIDATION', 'This instance is not linked to the template');
            forgetDryRuns(hostId);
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

  // Groups of instances
  const groupOut = (g: typeof hostGroups.$inferSelect) => ({ id: g.id, name: g.name, hostIds: members(g.id) });
  app.get(
    '/config/groups',
    { config: READ, schema: { response: { 200: okResponse({ groups: z.array(hostGroup) }) } } },
    () => Promise.resolve(ok({ groups: db.select().from(hostGroups).orderBy(hostGroups.name).all().map(groupOut) })),
  );

  app.post(
    '/config/groups',
    { config: WRITE, schema: { body: hostGroupBody, response: { 200: okResponse({ group: hostGroup }) } } },
    async (req) => {
      const { name, hostIds } = req.body;
      if (nameTaken(name)) throw new AppError('CONFLICT', `A group named ${name} already exists`);
      const created = await audited(db, req, { action: 'group.create', target: name }, () =>
        Promise.resolve(
          db.transaction((tx) => {
            const g = tx.insert(hostGroups).values({ name }).returning().get();
            setMembers(g.id, hostIds);
            return g;
          }),
        ),
      );
      return ok({ group: groupOut(created) });
    },
  );

  app.put(
    '/config/groups/:id',
    {
      config: WRITE,
      schema: { params: idParams, body: hostGroupBody, response: { 200: okResponse({ group: hostGroup }) } },
    },
    async (req) => {
      const g = group(req.params.id);
      const { name, hostIds } = req.body;
      if (nameTaken(name, g.id)) throw new AppError('CONFLICT', `A group named ${name} already exists`);
      await audited(db, req, { action: 'group.update', target: name, detail: `${hostIds.length} instances` }, () => {
        db.update(hostGroups).set({ name }).where(eq(hostGroups.id, g.id)).run();
        setMembers(g.id, hostIds);
        return Promise.resolve();
      });
      return ok({ group: groupOut(group(g.id)) });
    },
  );

  // The group only: templates linked through it lose those instances, files stay on them
  app.delete(
    '/config/groups/:id',
    { config: WRITE, schema: { params: idParams, response: { 200: okResponse() } } },
    async (req) => {
      const g = group(req.params.id);
      await audited(db, req, { action: 'group.delete', target: g.name }, () => {
        db.delete(hostGroups).where(eq(hostGroups.id, g.id)).run();
        return Promise.resolve();
      });
      return ok();
    },
  );

  const machineOf = (hostId: number, profile: MachineProfile) => ({
    hostId,
    profile,
    error: null,
    problems: machineProblems(profile),
    alignment: storedAlignment(app, hostId),
  });

  // Each instance's machine profile and what cannot ban there
  app.get(
    '/config/machines',
    { config: READ, schema: { response: { 200: okResponse({ machines: z.array(machineEntry) }) } } },
    async () => {
      const machines = await Promise.all(
        listHosts(db).map(async (host) => {
          try {
            return machineOf(host.id, await connector(host.id).machineProfile());
          } catch (err) {
            // Only our own errors say why: anything else may hold a server path
            return {
              hostId: host.id,
              profile: null,
              error: err instanceof AppError ? err.message : 'Profile unavailable',
              problems: [],
              alignment: storedAlignment(app, host.id),
            };
          }
        }),
      );
      return ok({ machines });
    },
  );

  // The machine's own banactions, in its HOST_FILE: tested, reloaded, put back if refused
  app.put(
    '/config/machines/:hostId',
    {
      config: PUSH,
      schema: { params: hostParams, body: hostActionsBody, response: { 200: okResponse({ machine: machineEntry }) } },
    },
    async (req) => {
      const { hostId } = req.params;
      const { banaction, banactionAllports } = req.body;
      const c = connector(hostId);
      await audited(
        db,
        req,
        {
          action: 'library.hostActions',
          hostId,
          target: `jail.d/${HOST_FILE}`,
          detail: `banaction=${banaction ?? '-'} banaction_allports=${banactionAllports ?? '-'}`,
        },
        () => c.setHostActions({ banaction, banactionAllports }, callerLabel(req)),
      );
      forgetDryRuns(hostId);
      return ok({ machine: machineOf(hostId, await c.machineProfile()) });
    },
  );
};
