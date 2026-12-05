import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { okResponse } from '../../shared/api.ts';
import { manualAddResult } from '../../shared/blocklists.ts';
import { firewallSetsResult, setCopyBody, setEntriesQuery, setEntriesResult } from '../../shared/firewallSets.ts';
import { getHost } from '../db/queries.ts';
import { copySetToManual, listedSets, readHostSets, searchEntries } from '../firewallSets.ts';
import { hostParams, ok } from '../http.ts';

// Reads the whole firewall of the machine: slower than other reads, but cached a minute
const SETS_RATE_LIMIT = { max: 60, timeWindow: '1 minute' };
// Same rights as adding to the manual list by hand: a ban's (write)
const COPY = { access: 'write', changesFail2ban: true, rateLimit: { max: 10, timeWindow: '1 minute' } } as const;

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
  app.post(
    '/hosts/:hostId/firewall/sets/copy',
    {
      config: COPY,
      schema: { params: hostParams, body: setCopyBody, response: { 200: okResponse(manualAddResult.shape) } },
    },
    async (req) => {
      const { hostId } = req.params;
      const connector = app.connect(getHost(app.db, hostId));
      return ok(await copySetToManual(app.db, connector, req, hostId, req.body.id));
    },
  );
  done();
};
