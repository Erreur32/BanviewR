import { isIP } from 'node:net';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { ipLocal, ipWhois } from '../../shared/ipInfo.ts';
import { allowInfo } from '../allowlist.ts';
import { ok } from '../http.ts';
import { lookupWhois } from '../ipWhois.ts';
import { safeRangeOf } from '../safeRanges.ts';

// A single address, never a name or a network
const ipParams = z.object({
  ip: z
    .string()
    .max(45)
    .refine((v) => isIP(v) !== 0, 'Not an IP address'),
});

export const ipRoutes: FastifyPluginAsyncZod = async (app) => {
  // Local only: GeoIP files and known ranges
  app.get(
    '/ips/:ip',
    { config: { access: 'read' }, schema: { params: ipParams, response: { 200: okResponse({ info: ipLocal }) } } },
    async (req) => {
      const { ip } = req.params;
      return ok({ info: { geo: app.geo.locate(ip), safe: safeRangeOf(ip), network: allowInfo(ip, app.geo.locate) } });
    },
  );

  // Leaves the machine: asked by a person's click, the UI says where the address goes
  app.get(
    '/ips/:ip/whois',
    {
      // A person only: a token (a script, an AI) never sends addresses out on its own
      config: { access: 'read', sessionOnly: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { params: ipParams, response: { 200: okResponse({ whois: ipWhois }) } },
    },
    async (req) => ok({ whois: await lookupWhois(req.params.ip) }),
  );
};
