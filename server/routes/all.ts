import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { allowCompare } from '../../shared/allowlist.ts';
import { okResponse } from '../../shared/api.ts';
import {
  banEverywhereBody,
  banEverywhereResult,
  banStats,
  domainStats,
  jailRow,
  locatedBan,
  threatRow,
  type UnreachableHost,
  unreachableHost,
} from '../../shared/fail2ban.ts';
import { allLogResult, logQuery } from '../../shared/logs.ts';
import { compareAllowLists } from '../allowlist.ts';
import { AppError } from '../appError.ts';
import { canAccessHost } from '../auth/access.ts';
import {
  readBanHistory,
  readBanStats,
  readDomainStats,
  readThreats,
  withBanTargets,
  withLineTargets,
} from '../banEvents.ts';
import { getHost, listHosts } from '../db/queries.ts';
import type { hosts } from '../db/schema.ts';
import { geoOfLines, located } from '../geoip.ts';
import { CLIENT_RATE_LIMIT, ok } from '../http.ts';
import { changeBan, listJailRows } from '../jailOps.ts';
import { ignoreOverview } from '../jailSettings.ts';

const READ = { access: 'read', rateLimit: CLIENT_RATE_LIMIT } as const;
const MAX_ACTIVE = 5000;

const unreachable = z.array(unreachableHost);

// Global view: the same reads as /hosts/:hostId/..., over every instance the caller may see.
// Not under :hostId, so per-instance tokens are filtered here, as in GET /hosts.
export const allRoutes: FastifyPluginAsyncZod = async (app) => {
  const visible = (req: FastifyRequest) =>
    listHosts(app.db).filter((h) => req.principal && canAccessHost(req.principal, h.id));

  // The history is in BanviewR's own database: one query over the instances
  const scopeOf = (req: FastifyRequest) => {
    const list = visible(req);
    return { ids: list.map((h) => h.id), names: new Map(list.map((h) => [h.id, h.name])) };
  };

  // Live data needs each fail2ban: asked in parallel, a silent one is reported, not fatal
  async function fromEach<T>(req: FastifyRequest, read: (host: typeof hosts.$inferSelect) => Promise<T[]>) {
    const down: UnreachableHost[] = [];
    const answers = await Promise.all(
      visible(req).map(async (host) => {
        try {
          return await read(host);
        } catch (err) {
          down.push({ hostId: host.id, name: host.name });
          app.log.warn({ hostId: host.id, err }, 'Instance left out of the global view');
          return [];
        }
      }),
    );
    return { rows: answers.flat(), unreachable: down.sort((a, b) => a.hostId - b.hostId) };
  }

  // Every instance's allow list (ignoreip) side by side: one read per jail on each, in parallel. An
  // instance that cannot answer (agent without AGENT_CONFIG, offline) is listed with the reason.
  app.get(
    '/all/ignoreip',
    { config: READ, schema: { response: { 200: okResponse({ compare: allowCompare }) } } },
    async (req) => {
      const lists = await Promise.all(
        visible(req).map(async (host) => {
          try {
            return {
              hostId: host.id,
              name: host.name,
              overview: await ignoreOverview(app.connect(host), req.ip),
              error: null,
            };
          } catch (err) {
            // Only our own errors say why: anything else may hold a server path
            const error = err instanceof AppError ? err.message : 'Instance unavailable';
            return { hostId: host.id, name: host.name, overview: null, error };
          }
        }),
      );
      return ok({ compare: compareAllowLists(lists, req.ip, app.geo.locate) });
    },
  );

  app.get(
    '/all/stats',
    {
      config: READ,
      schema: {
        querystring: z.object({
          days: z.coerce.number().int().min(0).max(3650).default(30),
          slots: z.stringbool().default(true),
        }),
        response: { 200: okResponse({ stats: banStats }) },
      },
    },
    async (req) => ok({ stats: readBanStats(app.db, scopeOf(req), req.query.days, app.geo.locate, req.query.slots) }),
  );

  app.get(
    '/all/history',
    {
      config: READ,
      schema: {
        querystring: z.object({
          ip: z.union([z.ipv4(), z.ipv6()]).optional(),
          limit: z.coerce.number().int().min(1).max(1000).default(100),
        }),
        response: { 200: okResponse({ bans: z.array(locatedBan) }) },
      },
    },
    async (req) => ok({ bans: readBanHistory(app.db, scopeOf(req), req.query, app.geo.locate) }),
  );

  app.get(
    '/all/threats',
    {
      config: READ,
      schema: {
        querystring: z.object({ hours: z.coerce.number().int().min(1).max(720).default(6) }),
        response: { 200: okResponse({ threats: z.array(threatRow) }) },
      },
    },
    async (req) => ok({ threats: readThreats(app.db, scopeOf(req), req.query.hours, app.geo.locate) }),
  );

  app.get(
    '/all/bans',
    {
      config: READ,
      schema: { response: { 200: okResponse({ bans: z.array(locatedBan), unreachable }) } },
    },
    async (req) => {
      const { rows, unreachable } = await fromEach(req, async (host) => {
        const bans = withBanTargets(app.db, host.id, await app.connect(host).activeBans());
        return bans.map((ban) => ({ ...ban, jail: `${host.name}/${ban.jail}`, hostId: host.id }));
      });
      return ok({ bans: located(app.geo.locate, rows.slice(0, MAX_ACTIVE)), unreachable });
    },
  );

  app.get(
    '/all/jails',
    {
      config: READ,
      schema: { response: { 200: okResponse({ jails: z.array(jailRow), unreachable }) } },
    },
    async (req) => {
      const { rows, unreachable } = await fromEach(req, async (host) => {
        const jails = await listJailRows(app.connect(host));
        return jails.map((jail) => ({ ...jail, name: `${host.name}/${jail.name}`, hostId: host.id }));
      });
      return ok({ jails: rows, unreachable });
    },
  );

  // One address on several instances, each in its jail, in parallel. Same checks as a ban on one
  // instance (own address refused, audit, notification), and a token restricted to some instances
  // only reaches those: the others answer FORBIDDEN.
  // fail2ban's log of every instance, merged by time; a page is the newest `limit` lines of all
  app.get(
    '/all/domains',
    {
      config: READ,
      schema: {
        querystring: z.object({ days: z.coerce.number().int().min(0).max(3650).default(30) }),
        response: { 200: okResponse({ stats: domainStats }) },
      },
    },
    async (req) => ok({ stats: readDomainStats(app.db, scopeOf(req), req.query.days, app.geo.locate) }),
  );

  app.get(
    '/all/logs',
    {
      config: { access: 'read', rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: { querystring: logQuery, response: { 200: okResponse(allLogResult.shape) } },
    },
    async (req) => {
      const unreadable: { hostId: number; name: string }[] = [];
      let more = false;
      const { rows, unreachable } = await fromEach(req, async (host) => {
        const result = await app.connect(host).logLines(req.query);
        if (!result.readable) unreadable.push({ hostId: host.id, name: host.name });
        more ||= result.more;
        return withLineTargets(app.db, host.id, result.lines).map((line) => ({ ...line, hostId: host.id }));
      });
      const sorted = rows.sort((a, b) => b.time - a.time);
      const lines = sorted.slice(0, req.query.limit);
      const geo = geoOfLines(app.geo.locate, lines);
      return ok({ lines, more: more || sorted.length > lines.length, geo, unreadable, unreachable });
    },
  );

  app.post(
    '/all/ban',
    {
      config: { access: 'write', rateLimit: { max: 10, timeWindow: '1 minute' }, changesFail2ban: true },
      schema: { body: banEverywhereBody, response: { 200: okResponse(banEverywhereResult.shape) } },
    },
    async (req) => {
      const { target, on } = req.body;
      const results = await Promise.all(
        on.map(async ({ hostId, jail }) => {
          try {
            if (!req.principal || !canAccessHost(req.principal, hostId)) {
              throw new AppError('FORBIDDEN', 'This token cannot reach this instance');
            }
            await changeBan(app.db, req, app.connect(getHost(app.db, hostId)), 'ban', { hostId, jail, target });
            return { hostId, jail, ok: true, code: null, error: null };
          } catch (err) {
            const known = err instanceof AppError;
            if (!known) app.log.warn({ hostId, err }, 'Ban on all instances failed on one');
            return {
              hostId,
              jail,
              ok: false,
              code: known ? err.code : 'INTERNAL',
              error: known ? err.message : 'Unexpected error',
            };
          }
        }),
      );
      return ok({ results });
    },
  );
};
