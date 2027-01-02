import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { allowChange, allowChangeResult, allowCompare } from '../../shared/allowlist.ts';
import { okResponse } from '../../shared/api.ts';
import {
  banEverywhereBody,
  banEverywhereResult,
  banStats,
  domainStats,
  historyQuery,
  historyResult,
  jailRow,
  locatedBan,
  threatRow,
  type UnreachableHost,
  unreachableHost,
} from '../../shared/fail2ban.ts';
import { allFirewallResult } from '../../shared/firewall.ts';
import { allAttemptsResult, allLogResult, logQuery } from '../../shared/logs.ts';
import { summary } from '../../shared/summary.ts';
import { allowInfo, compareAllowLists } from '../allowlist.ts';
import { changeAllowed, listAllowNames, setAllowName } from '../allowlistChanges.ts';
import { AppError } from '../appError.ts';
import { readAttempts } from '../attempts.ts';
import { audit } from '../audit.ts';
import { canAccessHost } from '../auth/access.ts';
import {
  readBanHistory,
  readBanStats,
  readDomainStats,
  readThreats,
  withBanTargets,
  withLineTargets,
} from '../banEvents.ts';
import { forgetIgnored } from '../cloudflareSync.ts';
import { getHost, listHosts } from '../db/queries.ts';
import { agents, type hosts } from '../db/schema.ts';
import { lastAudit } from '../firewallWatch.ts';
import { geoOfLines, located } from '../geoip.ts';
import { CLIENT_RATE_LIMIT, ok } from '../http.ts';
import { listNotes, setNote } from '../ipNotes.ts';
import { changeBan, listJailRows } from '../jailOps.ts';
import { ignoreOverview } from '../jailSettings.ts';
import { summaryOf } from '../summary.ts';

const READ = { access: 'read', rateLimit: CLIENT_RATE_LIMIT } as const;
const MAX_ACTIVE = 5000;
const MAX_ATTEMPTS = 1000;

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
      const agentIps = new Map(
        app.db
          .select({ hostId: agents.hostId, ip: agents.lastIp })
          .from(agents)
          .all()
          .map((a) => [a.hostId, a.ip]),
      );
      const lists = await Promise.all(
        visible(req).map(async (host) => {
          try {
            return {
              hostId: host.id,
              name: host.name,
              agentIp: agentIps.get(host.id) ?? null,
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
      // A token kept to some instances is not told of addresses that may belong to the others
      const kept = Boolean(req.principal?.hostIds);
      const names = kept ? [] : listAllowNames(app.db);
      const notes = kept ? undefined : listNotes(app.db);
      return ok({ compare: compareAllowLists(lists, req.ip, app.geo.locate, names, notes) });
    },
  );

  // An entry named, allowed on some instances and no longer on others: every running jail of each.
  // An instance that fails does not stop the others, its reason comes back.
  app.post(
    '/all/ignoreip',
    {
      config: { access: 'admin', rateLimit: { max: 20, timeWindow: '1 minute' }, changesFail2ban: true },
      schema: { body: allowChange, response: { 200: okResponse(allowChangeResult.shape) } },
    },
    async (req) => {
      const { entry, name, mine, note, addTo, removeFrom } = req.body;
      const targets = visible(req).filter((h) => addTo.includes(h.id) || removeFrom.includes(h.id));
      if (targets.length < new Set([...addTo, ...removeFrom]).size) throw new AppError('NOT_FOUND', 'Unknown instance');
      const info = allowInfo(entry, app.geo.locate);
      if (addTo.length > 0 && info.kind === 'dns') {
        throw new AppError('VALIDATION', 'An address or a network, not a host name');
      }
      if (addTo.length > 0 && info.wide) {
        throw new AppError('VALIDATION', 'Too wide: a large part of the Internet would never be banned');
      }
      // First: refused as a whole when one of its tags is gone
      if (note) setNote(app.db, req, { entry, ...note });
      setAllowName(app.db, { entry, name, mine });
      audit(req, { action: 'allowlist.name', ok: true, target: entry, detail: mine ? `${name} (own address)` : name });
      const results = await Promise.all(
        targets.map(async (host) => {
          const base = { hostId: host.id, name: host.name };
          const action = addTo.includes(host.id) ? ('add' as const) : ('remove' as const);
          try {
            const done = await changeAllowed(app.db, req, app.connect(host), { hostId: host.id, entry, action });
            return { ...base, ...done, error: null };
          } catch (err) {
            app.log.warn({ hostId: host.id, err }, 'Allow list not changed');
            const error = err instanceof AppError ? err.message : 'Instance unavailable';
            return { ...base, jails: 0, persisted: false, error };
          }
        }),
      );
      // The next round sends Cloudflare nothing that was just allowed
      forgetIgnored();
      return ok({ results });
    },
  );

  // One call for a monitoring tool, in place of stats, threats, bans, jails and hosts
  app.get('/all/summary', { config: READ, schema: { response: { 200: okResponse({ summary }) } } }, async (req) =>
    ok({ summary: await summaryOf(app, visible(req)) }),
  );

  // The last audit of each instance, kept by the hourly watch: nothing is started on the machines, so it
  // can be read often. checkedAt null: none yet since BanviewR started
  app.get(
    '/all/firewall',
    { config: READ, schema: { response: { 200: okResponse(allFirewallResult.shape) } } },
    async (req) =>
      ok({
        firewalls: visible(req).map(({ id, name }) => {
          const last = lastAudit(app, id);
          return { hostId: id, name, checkedAt: last?.at.toISOString() ?? null, audit: last?.audit ?? null };
        }),
      }),
  );

  // Failures being counted on every instance: who is about to be banned, the closest first
  app.get(
    '/all/attempts',
    {
      // A read per jail and the log, on each instance
      config: { access: 'read', rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { response: { 200: okResponse(allAttemptsResult.shape) } },
    },
    async (req) => {
      const unreadable: { hostId: number; name: string }[] = [];
      const { rows, unreachable } = await fromEach(req, async (host) => {
        const { readable, attempts } = await readAttempts(app.connect(host));
        if (!readable) unreadable.push({ hostId: host.id, name: host.name });
        return attempts.map((a) => ({ ...a, jail: `${host.name}/${a.jail}`, hostId: host.id }));
      });
      const attempts = rows.sort((a, b) => a.maxretry - a.count - (b.maxretry - b.count) || b.last - a.last);
      const shown = attempts.slice(0, MAX_ATTEMPTS);
      return ok({ attempts: shown, geo: geoOfLines(app.geo.locate, shown), unreadable, unreachable });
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
        querystring: historyQuery,
        response: { 200: okResponse(historyResult.shape) },
      },
    },
    async (req) => ok(readBanHistory(app.db, scopeOf(req), req.query, app.geo.locate)),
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
