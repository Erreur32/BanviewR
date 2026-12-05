import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { configFileRef, configFilesResult, configWriteBody } from '../../shared/config.ts';
import { audited } from '../audit.ts';
import { isEditable } from '../connectors/configFiles.ts';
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
};
