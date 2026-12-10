import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { updateStatus } from '../../shared/updates.ts';
import { audited } from '../audit.ts';
import { ADMIN_SESSION, ok } from '../http.ts';
import { checkLatest, updateStatus as readStatus, setUpdateCheck, updateCheckOn } from '../updateCheck.ts';

const statusResponse = okResponse({ status: updateStatus });
const LIMIT = { max: 5, timeWindow: '1 minute' };

export const updateRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/updates', { config: ADMIN_SESSION, schema: { response: { 200: statusResponse } } }, async () =>
    ok({ status: readStatus(app.db) }),
  );

  // Turned on, the first check runs at once so the answer says whether it works
  app.put(
    '/updates',
    {
      config: { ...ADMIN_SESSION, rateLimit: LIMIT },
      schema: { body: z.object({ enabled: z.boolean() }), response: { 200: statusResponse } },
    },
    async (req) => {
      const { enabled } = req.body;
      const entry = { action: 'updates.check', target: 'api.github.com', detail: enabled ? 'on' : 'off' };
      await audited(app.db, req, entry, async () => setUpdateCheck(app.db, enabled));
      if (enabled) await checkLatest();
      return ok({ status: readStatus(app.db) });
    },
  );

  app.post(
    '/updates/check',
    { config: { ...ADMIN_SESSION, rateLimit: LIMIT }, schema: { response: { 200: statusResponse } } },
    async () => {
      if (updateCheckOn(app.db)) await checkLatest();
      return ok({ status: readStatus(app.db) });
    },
  );
};
