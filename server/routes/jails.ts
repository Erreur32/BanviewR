import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import {
  banBody,
  banManyBody,
  banManyResult,
  banStats,
  domainStats,
  filterTestBody,
  filterTestResult,
  ignoreOverview,
  jailAction,
  jailCreateBody,
  jailName,
  jailRow,
  jailSettings,
  jailSettingsChange,
  jailSettingsResult,
  jailSourceChange,
  jailStatus,
  locatedBan,
  threatRow,
  unbanTarget,
} from '../../shared/fail2ban.ts';
import { firewallAudit } from '../../shared/firewall.ts';
import { readBanHistory, readBanStats, readDomainStats, readThreats, withBanTargets } from '../banEvents.ts';
import { getHost } from '../db/queries.ts';
import { readFirewallAudit } from '../firewallAudit.ts';
import { recordAlignment } from '../firewallWatch.ts';
import { located } from '../geoip.ts';
import { CLIENT_RATE_LIMIT, hostParams, ok } from '../http.ts';
import { changeJailSource, createJail } from '../jailCreate.ts';
import { changeBan, listJailRows, runJailAction } from '../jailOps.ts';
import {
  banMany,
  changeJailSettings,
  ignoreOverview as readIgnoreOverview,
  timedBan,
  unbanAll,
} from '../jailSettings.ts';

const jailParams = hostParams.extend({ jail: jailName });
const WRITE = { access: 'write', rateLimit: CLIENT_RATE_LIMIT, changesFail2ban: true } as const;
const READ = { access: 'read', rateLimit: CLIENT_RATE_LIMIT } as const;
const SETTINGS = { access: 'admin', rateLimit: CLIENT_RATE_LIMIT, changesFail2ban: true } as const;
// One audit starts a dozen processes
const AUDIT_RATE_LIMIT = { max: 10, timeWindow: '1 minute' };

export const jailRoutes: FastifyPluginAsyncZod = async (app) => {
  const connector = (hostId: number) => app.connect(getHost(app.db, hostId));

  app.get(
    '/hosts/:hostId/jails',
    { config: READ, schema: { params: hostParams, response: { 200: okResponse({ jails: z.array(jailRow) }) } } },
    async (req) => ok({ jails: await listJailRows(connector(req.params.hostId)) }),
  );

  app.get(
    '/hosts/:hostId/jails/:jail',
    { config: READ, schema: { params: jailParams, response: { 200: okResponse({ jail: jailStatus }) } } },
    async (req) => ok({ jail: await connector(req.params.hostId).jail(req.params.jail) }),
  );

  // duration: shorter than the jail's bantime, BanviewR unbans it then
  app.post(
    '/hosts/:hostId/jails/:jail/ban',
    { config: WRITE, schema: { params: jailParams, body: banBody, response: { 200: okResponse() } } },
    async (req) => {
      const { hostId, jail } = req.params;
      const { target, duration } = req.body;
      if (duration) await timedBan(app.db, req, connector(hostId), { hostId, jail, target, duration });
      else await changeBan(app.db, req, connector(hostId), 'ban', { hostId, jail, target });
      return ok();
    },
  );

  // One by one on the instance: the rate limit counts the request, not the addresses
  app.post(
    '/hosts/:hostId/jails/:jail/ban-many',
    {
      config: { ...WRITE, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { params: jailParams, body: banManyBody, response: { 200: okResponse(banManyResult.shape) } },
    },
    async (req) => {
      const { hostId, jail } = req.params;
      return ok(await banMany(app.db, req, connector(hostId), { hostId, jail, ...req.body }));
    },
  );

  app.post(
    '/hosts/:hostId/jails/:jail/unban',
    {
      config: WRITE,
      schema: { params: jailParams, body: z.object({ target: unbanTarget }), response: { 200: okResponse() } },
    },
    async (req) => {
      const { hostId, jail } = req.params;
      await changeBan(app.db, req, connector(hostId), 'unban', { hostId, jail, target: req.body.target });
      return ok();
    },
  );

  app.post(
    '/hosts/:hostId/jails/:jail/unban-all',
    { config: WRITE, schema: { params: jailParams, response: { 200: okResponse({ unbanned: z.number() }) } } },
    async (req) => {
      const { hostId, jail } = req.params;
      return ok({ unbanned: await unbanAll(app.db, req, connector(hostId), hostId, jail) });
    },
  );

  // One read per jail: on an agent, only with AGENT_CONFIG set on its machine
  app.get(
    '/hosts/:hostId/ignoreip',
    { config: READ, schema: { params: hostParams, response: { 200: okResponse({ overview: ignoreOverview }) } } },
    async (req) => ok({ overview: await readIgnoreOverview(connector(req.params.hostId), req.ip) }),
  );

  // A new jail (and its filter): admins, like the config editor it goes through
  app.post(
    '/hosts/:hostId/jails',
    {
      config: { ...SETTINGS, rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: { params: hostParams, body: jailCreateBody, response: { 200: okResponse() } },
    },
    async (req) => {
      const { hostId } = req.params;
      await createJail(app.db, req, connector(hostId), hostId, req.body);
      return ok();
    },
  );

  app.patch(
    '/hosts/:hostId/jails/:jail/source',
    {
      config: { ...SETTINGS, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { params: jailParams, body: jailSourceChange, response: { 200: okResponse() } },
    },
    async (req) => {
      const { hostId, jail } = req.params;
      await changeJailSource(app.db, req, connector(hostId), hostId, jail, req.body);
      return ok();
    },
  );

  app.get(
    '/hosts/:hostId/jails/:jail/settings',
    { config: READ, schema: { params: jailParams, response: { 200: okResponse(jailSettingsResult.shape) } } },
    async (req) => {
      const host = connector(req.params.hostId);
      const [settings, persistable] = await Promise.all([host.jailSettings(req.params.jail), host.configWritable()]);
      return ok({ settings, persistable });
    },
  );

  // Nothing changes, but each test starts a process on the machine
  app.post(
    '/hosts/:hostId/jails/:jail/filter-test',
    {
      config: { access: 'write', rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { params: jailParams, body: filterTestBody, response: { 200: okResponse({ result: filterTestResult }) } },
    },
    async (req) => {
      const { lines, failregex } = req.body;
      return ok({ result: await connector(req.params.hostId).testFilter(req.params.jail, lines, failregex) });
    },
  );

  // Settings decide what gets banned at all: admins only, like the rest of the configuration
  app.patch(
    '/hosts/:hostId/jails/:jail/settings',
    {
      config: SETTINGS,
      schema: {
        params: jailParams,
        body: jailSettingsChange,
        response: { 200: okResponse({ settings: jailSettings, persisted: z.boolean() }) },
      },
    },
    async (req) => {
      const { hostId, jail } = req.params;
      return ok(await changeJailSettings(app.db, req, connector(hostId), hostId, jail, req.body));
    },
  );

  app.post(
    '/hosts/:hostId/jails/:jail/:action',
    {
      config: WRITE,
      schema: { params: jailParams.extend({ action: jailAction }), response: { 200: okResponse() } },
    },
    async (req) => {
      const { hostId, jail, action } = req.params;
      await runJailAction(app.db, req, connector(hostId), { hostId, jail, action });
      return ok();
    },
  );

  app.get(
    '/hosts/:hostId/bans',
    {
      config: READ,
      schema: {
        params: hostParams,
        // active: bans running now, otherwise the latest ones, expired or not
        querystring: z.object({
          active: z.stringbool().default(true),
          limit: z.coerce.number().int().min(1).max(500).default(100),
        }),
        response: { 200: okResponse({ bans: z.array(locatedBan) }) },
      },
    },
    async (req) => {
      const host = connector(req.params.hostId);
      const { active, limit } = req.query;
      const bans = await (active ? host.activeBans() : host.recentBans(limit));
      return ok({ bans: located(app.geo.locate, withBanTargets(app.db, req.params.hostId, bans)) });
    },
  );

  app.get(
    '/hosts/:hostId/stats',
    {
      config: READ,
      schema: {
        params: hostParams,
        // 0 = everything
        // slots=false leaves out the hourly slots
        querystring: z.object({
          days: z.coerce.number().int().min(0).max(3650).default(30),
          slots: z.stringbool().default(true),
        }),
        response: { 200: okResponse({ stats: banStats }) },
      },
    },
    // From the local history: it outlives fail2ban's purge and needs no running fail2ban
    async (req) => {
      getHost(app.db, req.params.hostId);
      const { days, slots } = req.query;
      return ok({ stats: readBanStats(app.db, req.params.hostId, days, app.geo.locate, slots) });
    },
  );

  app.get(
    '/hosts/:hostId/domains',
    {
      config: READ,
      schema: {
        params: hostParams,
        querystring: z.object({ days: z.coerce.number().int().min(0).max(3650).default(30) }),
        response: { 200: okResponse({ stats: domainStats }) },
      },
    },
    async (req) => {
      getHost(app.db, req.params.hostId);
      return ok({ stats: readDomainStats(app.db, req.params.hostId, req.query.days, app.geo.locate) });
    },
  );

  app.get(
    '/hosts/:hostId/history',
    {
      config: READ,
      schema: {
        params: hostParams,
        querystring: z.object({
          ip: z.union([z.ipv4(), z.ipv6()]).optional(),
          limit: z.coerce.number().int().min(1).max(1000).default(100),
        }),
        response: { 200: okResponse({ bans: z.array(locatedBan) }) },
      },
    },
    async (req) => {
      getHost(app.db, req.params.hostId);
      return ok({ bans: readBanHistory(app.db, req.params.hostId, req.query, app.geo.locate) });
    },
  );

  app.get(
    '/hosts/:hostId/threats',
    {
      config: READ,
      schema: {
        params: hostParams,
        querystring: z.object({ hours: z.coerce.number().int().min(1).max(720).default(6) }),
        response: { 200: okResponse({ threats: z.array(threatRow) }) },
      },
    },
    async (req) => {
      getHost(app.db, req.params.hostId);
      return ok({ threats: readThreats(app.db, req.params.hostId, req.query.hours, app.geo.locate) });
    },
  );

  app.get(
    '/hosts/:hostId/firewall',
    {
      config: { access: 'read', rateLimit: AUDIT_RATE_LIMIT },
      schema: { params: hostParams, response: { 200: okResponse({ audit: firewallAudit }) } },
    },
    async (req) => {
      const audit = await readFirewallAudit(connector(req.params.hostId));
      recordAlignment(app, req.params.hostId, audit.alignment);
      return ok({ audit });
    },
  );
};
