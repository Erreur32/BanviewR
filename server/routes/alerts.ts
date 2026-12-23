import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { alertsResult } from '../../shared/alerts.ts';
import { okResponse } from '../../shared/api.ts';
import { readAlerts } from '../alerts.ts';
import { canAccessHost } from '../auth/access.ts';
import { getHost, listHosts } from '../db/queries.ts';
import { CLIENT_RATE_LIMIT, hostParams, ok } from '../http.ts';

const READ = { access: 'read', rateLimit: CLIENT_RATE_LIMIT } as const;
const response = { 200: okResponse(alertsResult.shape) };

export const alertRoutes: FastifyPluginCallbackZod = (app, _opts, done) => {
  // Cloudflare and the notifications belong to signed-in admins, tokens are refused there too
  const isAdmin = (req: FastifyRequest) => req.principal?.kind === 'user' && req.principal.role === 'admin';

  app.get('/hosts/:hostId/alerts', { config: READ, schema: { params: hostParams, response } }, async (req) =>
    ok(await readAlerts(app, [getHost(app.db, req.params.hostId)], isAdmin(req))),
  );

  // Not under :hostId, so per-instance tokens are filtered here
  app.get('/all/alerts', { config: READ, schema: { response } }, async (req) => {
    const visible = listHosts(app.db).filter((h) => req.principal && canAccessHost(req.principal, h.id));
    return ok(await readAlerts(app, visible, isAdmin(req)));
  });
  done();
};
