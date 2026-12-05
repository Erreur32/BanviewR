import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { okResponse } from '../../shared/api.ts';
import { attemptsResult, logQuery, logResult } from '../../shared/logs.ts';
import { readAttempts } from '../attempts.ts';
import { getHost } from '../db/queries.ts';
import { hostParams, ok } from '../http.ts';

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
    async (req) => ok(await connector(req.params.hostId).logLines(req.query)),
  );

  app.get(
    '/hosts/:hostId/attempts',
    { config: LOG_READ, schema: { params: hostParams, response: { 200: okResponse(attemptsResult.shape) } } },
    async (req) => ok(await readAttempts(connector(req.params.hostId))),
  );
  done();
};
