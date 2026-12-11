import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { favicon, faviconSettings } from '../../shared/favicons.ts';
import { audited } from '../audit.ts';
import { AppError } from '../errors.ts';
import { faviconsOn, getFavicon, knownDomain, normalizeDomain, setFavicons } from '../favicons.ts';
import { ADMIN_SESSION, ok } from '../http.ts';

// For the web pages only: an API token has no use for an icon
const READ_SESSION = { access: 'read', sessionOnly: true } as const;

export const faviconRoutes: FastifyPluginAsyncZod = async (app) => {
  const settingsResponse = okResponse(faviconSettings.shape);

  app.get('/favicons', { config: READ_SESSION, schema: { response: { 200: settingsResponse } } }, async () =>
    ok({ enabled: faviconsOn(app.db) }),
  );

  app.put(
    '/favicons',
    {
      config: { ...ADMIN_SESSION, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { body: faviconSettings, response: { 200: settingsResponse } },
    },
    async (req) => {
      const { enabled } = req.body;
      const entry = { action: 'favicons.fetch', target: 'sites of the ban history', detail: enabled ? 'on' : 'off' };
      await audited(app.db, req, entry, async () => setFavicons(app.db, enabled));
      return ok({ enabled });
    },
  );

  // JSON with a data URI, not a raw image: the page shows it without another request
  app.get(
    '/favicons/:domain',
    {
      config: { ...READ_SESSION, rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: { params: z.object({ domain: z.string().max(253) }), response: { 200: okResponse(favicon.shape) } },
    },
    async (req) => {
      const domain = normalizeDomain(req.params.domain);
      if (!domain) throw new AppError('VALIDATION', 'Not a site name');
      if (!faviconsOn(app.db) || !knownDomain(app.db, domain)) return ok({ domain, dataUri: null });
      return ok({ domain, dataUri: (await getFavicon(domain)) || null });
    },
  );
};
