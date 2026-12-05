import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { okResponse } from '../../shared/api.ts';
import { firewallSetsResult, setEntriesQuery, setEntriesResult } from '../../shared/firewallSets.ts';
import { getHost } from '../db/queries.ts';
import { listedSets, readHostSets, searchEntries } from '../firewallSets.ts';
import { hostParams, ok } from '../http.ts';

// Reads the whole firewall of the machine: slower than other reads, but cached 15 seconds
const SETS_RATE_LIMIT = { max: 60, timeWindow: '1 minute' };

// Registers routes only, nothing to wait for
export const firewallSetRoutes: FastifyPluginCallbackZod = (app, _opts, done) => {
  const read = (hostId: number) => readHostSets(app.db, app.connect(getHost(app.db, hostId)), hostId);

  app.get(
    '/hosts/:hostId/firewall/sets',
    {
      config: { access: 'read', rateLimit: SETS_RATE_LIMIT },
      schema: { params: hostParams, response: { 200: okResponse(firewallSetsResult.shape) } },
    },
    async (req) => ok(listedSets(await read(req.params.hostId))),
  );

  app.get(
    '/hosts/:hostId/firewall/sets/entries',
    {
      config: { access: 'read', rateLimit: SETS_RATE_LIMIT },
      schema: {
        params: hostParams,
        querystring: setEntriesQuery,
        response: { 200: okResponse(setEntriesResult.shape) },
      },
    },
    async (req) => ok(searchEntries(await read(req.params.hostId), req.query)),
  );
  done();
};
