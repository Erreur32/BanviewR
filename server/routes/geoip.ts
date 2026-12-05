import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { geoDbStatus } from '../../shared/geoip.ts';
import { audited } from '../audit.ts';
import { autoUpdateOn, setAutoUpdate } from '../geoipUpdates.ts';
import { ADMIN_SESSION, CLIENT_RATE_LIMIT, ok } from '../http.ts';

const statusResponse = okResponse({ databases: z.array(geoDbStatus), autoUpdate: z.boolean() });

export const geoipRoutes: FastifyPluginAsyncZod = async (app) => {
  const current = () => ({ databases: app.geo.status(), autoUpdate: autoUpdateOn(app.db) });

  app.get(
    '/geoip',
    { config: { access: 'read', rateLimit: CLIENT_RATE_LIMIT }, schema: { response: { 200: statusResponse } } },
    async () => ok(current()),
  );

  // Reaches download.db-ip.com, so only a signed-in admin starts it
  app.post(
    '/geoip/download',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 3, timeWindow: '10 minutes' } },
      schema: { response: { 200: statusResponse } },
    },
    async (req) => {
      await audited(app.db, req, { action: 'geoip.download', target: 'download.db-ip.com' }, () => app.geo.download());
      return ok(current());
    },
  );

  // The city database, about 60 MB from download.db-ip.com and 130 MB in memory: only when asked
  app.post(
    '/geoip/city',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 3, timeWindow: '10 minutes' } },
      schema: { response: { 200: statusResponse } },
    },
    async (req) => {
      const entry = { action: 'geoip.download', target: 'download.db-ip.com', detail: 'city' };
      await audited(app.db, req, entry, () => app.geo.download('city'));
      return ok(current());
    },
  );

  // Set aside (city.mmdb.off), not deleted: memory back, map back to country points
  app.delete(
    '/geoip/city',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { response: { 200: statusResponse } },
    },
    async (req) => {
      await audited(app.db, req, { action: 'geoip.cityoff', target: 'city.mmdb' }, () =>
        Promise.resolve(app.geo.dropCity()),
      );
      return ok(current());
    },
  );

  // Opt-in monthly update: checked once a day, DB-IP asked only when a newer file is due
  app.put(
    '/geoip/auto-update',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { body: z.object({ enabled: z.boolean() }), response: { 200: statusResponse } },
    },
    async (req) => {
      const { enabled } = req.body;
      const entry = { action: 'geoip.autoupdate', target: 'download.db-ip.com', detail: enabled ? 'on' : 'off' };
      await audited(app.db, req, entry, async () => setAutoUpdate(app.db, enabled));
      return ok(current());
    },
  );
};
