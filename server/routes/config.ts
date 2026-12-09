import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import {
  configFileRef,
  configFilesResult,
  configWriteBody,
  filterLocalBody,
  splitJailLocalBody,
  splitJailLocalResult,
} from '../../shared/config.ts';
import { audited } from '../audit.ts';
import { isEditable, planJailLocalSplit } from '../connectors/configFiles.ts';
import { getHost } from '../db/queries.ts';
import { AppError } from '../errors.ts';
import { ADMIN_SESSION, hostParams, ok } from '../http.ts';
import { callerLabel } from '../jailOps.ts';

// fail2ban's config editor. Signed-in admins only, never a token: these files decide what gets banned,
// and some hold secrets. A write asks the password again and reloads fail2ban.
const READ = { ...ADMIN_SESSION, rateLimit: { max: 60, timeWindow: '1 minute' } };
// A file's content (secrets masked) asks the password again too when the sign-in is old
const READ_FILE = { ...READ, recentAuth: true };
const WRITE = {
  ...ADMIN_SESSION,
  recentAuth: true,
  changesFail2ban: true,
  rateLimit: { max: 10, timeWindow: '1 minute' },
};

export const configRoutes: FastifyPluginAsyncZod = async (app) => {
  const connector = (hostId: number) => app.connect(getHost(app.db, hostId));
  const editable = (dir: string, name: string) => {
    if (!isEditable(dir as never, name)) throw new AppError('FORBIDDEN', 'Only .local files in jail.d and filter.d');
    return dir as 'jail.d' | 'filter.d';
  };

  app.get(
    '/hosts/:hostId/config/files',
    { config: READ, schema: { params: hostParams, response: { 200: okResponse(configFilesResult.shape) } } },
    async (req) => ok(await connector(req.params.hostId).configFiles()),
  );

  app.get(
    '/hosts/:hostId/config/file',
    {
      config: READ_FILE,
      schema: {
        params: hostParams,
        querystring: configFileRef,
        response: { 200: okResponse({ content: z.string() }) },
      },
    },
    async (req) => {
      const { dir, name } = req.query;
      return ok({ content: await connector(req.params.hostId).readConfigFile(dir, name) });
    },
  );

  app.put(
    '/hosts/:hostId/config/file',
    { config: WRITE, schema: { params: hostParams, body: configWriteBody, response: { 200: okResponse() } } },
    async (req) => {
      const { hostId } = req.params;
      const { dir, name, content } = req.body;
      const target = `${dir}/${name}`;
      await audited(app.db, req, { action: 'config.write', hostId, target, detail: `${content.length} chars` }, () =>
        connector(hostId).writeConfigFile(editable(dir, name), name, content, callerLabel(req)),
      );
      return ok();
    },
  );

  // Set aside (renamed), not deleted: the copy stays next to it
  app.delete(
    '/hosts/:hostId/config/file',
    { config: WRITE, schema: { params: hostParams, querystring: configFileRef, response: { 200: okResponse() } } },
    async (req) => {
      const { hostId } = req.params;
      const { dir, name } = req.query;
      await audited(app.db, req, { action: 'config.remove', hostId, target: `${dir}/${name}` }, () =>
        connector(hostId).writeConfigFile(editable(dir, name), name, null, callerLabel(req)),
      );
      return ok();
    },
  );

  // jail.local made editable: each jail's editable keys copied to jail.d/<jail>.local, in one write
  // (one test, one reload, all or none). apply false gives the plan only. jail.local stays as it is.
  app.post(
    '/hosts/:hostId/config/split-jail-local',
    {
      config: WRITE,
      schema: {
        params: hostParams,
        body: splitJailLocalBody,
        response: { 200: okResponse(splitJailLocalResult.shape) },
      },
    },
    async (req) => {
      const { hostId } = req.params;
      const { apply, jails } = req.body;
      const c = connector(hostId);
      const { files } = await c.configFiles();
      if (!files.some((f) => f.dir === '' && f.name === 'jail.local')) {
        throw new AppError('NOT_FOUND', 'This instance has no jail.local');
      }
      const inJailD = new Set(files.filter((f) => f.dir === 'jail.d').map((f) => f.name));
      const day = new Date().toISOString().slice(0, 10);
      const note = `# Copied from jail.local by BanviewR on ${day}: change this jail here.\n# jail.d is read after jail.local: these values win over the ones still written there.`;
      const plan = planJailLocalSplit(await c.readConfigFile('', 'jail.local'), inJailD, note);
      const chosen = plan.filter((e) => e.skipped === null && (!jails || jails.includes(e.jail)));
      const result = (written: string[]) => ok({ jails: plan.map(({ content: _, ...entry }) => entry), written });
      if (!apply) return result([]);
      if (chosen.length === 0) throw new AppError('VALIDATION', 'No jail of jail.local can move to jail.d');
      const names = chosen.map((e) => e.file);
      await audited(
        app.db,
        req,
        { action: 'config.splitJailLocal', hostId, target: 'jail.local', detail: names.join(', ').slice(0, 500) },
        () =>
          c.writeConfigFiles(
            'jail.d',
            chosen.map((e) => ({ name: e.file, content: e.content })),
            callerLabel(req),
          ),
      );
      return result(names);
    },
  );

  // A .conf filter made editable: copied whole to the .local of the same name, read after it
  app.post(
    '/hosts/:hostId/config/filter-local',
    {
      config: WRITE,
      schema: { params: hostParams, body: filterLocalBody, response: { 200: okResponse({ name: z.string() }) } },
    },
    async (req) => {
      const { hostId } = req.params;
      const { name } = req.body;
      const local = name.replace(/\.conf$/, '.local');
      const c = connector(hostId);
      const { files } = await c.configFiles();
      if (!files.some((f) => f.dir === 'filter.d' && f.name === name))
        throw new AppError('NOT_FOUND', 'File not found');
      if (files.some((f) => f.dir === 'filter.d' && f.name === local)) {
        throw new AppError('CONFLICT', `filter.d/${local} already exists: edit it`);
      }
      const day = new Date().toISOString().slice(0, 10);
      const content = `# Copied from ${name} by BanviewR on ${day}: change this filter here, it wins over ${name}.\n${await c.readConfigFile('filter.d', name)}`;
      await audited(app.db, req, { action: 'config.filterLocal', hostId, target: `filter.d/${local}` }, () =>
        c.writeConfigFile('filter.d', local, content, callerLabel(req)),
      );
      return ok({ name: local });
    },
  );
};
