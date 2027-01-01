import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { loglevel, loglevelResult } from '../../shared/fail2ban.ts';
import { attemptsResult, logQuery, logResult } from '../../shared/logs.ts';
import { readAttempts } from '../attempts.ts';
import { withLineTargets } from '../banEvents.ts';
import { getHost } from '../db/queries.ts';
import { geoOfLines } from '../geoip.ts';
import { CLIENT_RATE_LIMIT, hostParams, ok } from '../http.ts';
import { changeLoglevel } from '../jailSettings.ts';

// Each read goes through fail2ban's log (cached while the file does not change)
const LOG_READ = { access: 'read', rateLimit: { max: 60, timeWindow: '1 minute' } } as const;

// Registers routes only, nothing to wait for
export const logRoutes: FastifyPluginCallbackZod = (app, _opts, done) => {
  const connector = (hostId: number) => app.connect(getHost(app.db, hostId));

  app.get(
    '/hosts/:hostId/logs',
    {
      config: LOG_READ,
      schema: { params: hostParams, querystring: logQuery, response: { 200: okResponse(logResult.shape) } },
    },
    async (req) => {
      const result = await connector(req.params.hostId).logLines(req.query);
      const lines = withLineTargets(app.db, req.params.hostId, result.lines);
      return ok({ ...result, lines, geo: geoOfLines(app.geo.locate, lines) });
    },
  );

  app.get(
    '/hosts/:hostId/attempts',
    { config: LOG_READ, schema: { params: hostParams, response: { 200: okResponse(attemptsResult.shape) } } },
    async (req) => {
      const result = await readAttempts(connector(req.params.hostId));
      return ok({ ...result, geo: geoOfLines(app.geo.locate, result.attempts) });
    },
  );
  app.get(
    '/hosts/:hostId/loglevel',
    {
      config: { access: 'read', rateLimit: CLIENT_RATE_LIMIT },
      schema: { params: hostParams, response: { 200: okResponse(loglevelResult.shape) } },
    },
    async (req) => {
      const host = connector(req.params.hostId);
      const [level, persistable] = await Promise.all([host.loglevel(), host.configWritable()]);
      return ok({ level, persistable });
    },
  );

  // Like the jail settings: admins only, it changes how fail2ban runs
  app.put(
    '/hosts/:hostId/loglevel',
    {
      config: { access: 'admin', rateLimit: CLIENT_RATE_LIMIT, changesFail2ban: true },
      schema: {
        params: hostParams,
        body: z.object({ level: loglevel }),
        response: { 200: okResponse({ level: loglevel.nullable(), persisted: z.boolean() }) },
      },
    },
    async (req) => {
      const { hostId } = req.params;
      return ok(await changeLoglevel(app.db, req, connector(hostId), hostId, req.body.level));
    },
  );
  done();
};
