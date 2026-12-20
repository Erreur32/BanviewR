import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import {
  blocklistBody,
  blocklistPatch,
  blocklistRow,
  holdingResult,
  manualAddBody,
  manualAddResult,
  manualListResult,
} from '../../shared/blocklists.ts';
import { audit, audited } from '../audit.ts';
import { isLoading, loadBlocklist, maskListUrl, removeCopy, setName, toBlocklistRow } from '../blocklists.ts';
import { getHost } from '../db/queries.ts';
import { blocklists } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { forgetFirewallSets } from '../firewallSets.ts';
import { ADMIN_SESSION, CLIENT_RATE_LIMIT, hostParams, ok } from '../http.ts';
import { signedInIps } from '../jailOps.ts';
import { addManualEntries, listsHolding, manualEntries, removeManualEntry } from '../manualBlocklist.ts';

const listParams = hostParams.extend({ id: z.coerce.number().int().positive() });
// Changes write to the host firewall and download from the list's site
const CHANGE = { ...ADMIN_SESSION, rateLimit: { max: 20, timeWindow: '1 minute' }, changesFail2ban: true };
const rowResponse = okResponse({ blocklist: blocklistRow });
// Entries of the manual list: a ban's rights, a little slower than reads
const ENTRY_CHANGE = {
  access: 'write',
  changesFail2ban: true,
  rateLimit: { max: 30, timeWindow: '1 minute' },
} as const;

export const blocklistRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const find = (hostId: number, id: number) => {
    const list = db
      .select()
      .from(blocklists)
      .where(and(eq(blocklists.id, id), eq(blocklists.hostId, hostId)))
      .get();
    if (!list) throw new AppError('NOT_FOUND', 'Blocklist not found');
    return list;
  };
  const idle = (id: number) => {
    if (isLoading(id)) throw new AppError('CONFLICT', 'This list is loading, try again in a moment');
  };
  const connector = (hostId: number) => app.connect(getHost(db, hostId));
  const toRow = (list: typeof blocklists.$inferSelect) =>
    toBlocklistRow(list, getHost(db, list.hostId).mode === 'agent');
  // A change loads or drops sets: the sets view must not show the firewall as it was
  app.addHook('onSend', (req, _reply, payload, done) => {
    const { hostId } = req.params as { hostId?: string };
    if (req.method !== 'GET' && hostId) forgetFirewallSets(Number(hostId));
    done(null, payload);
  });

  app.get(
    '/hosts/:hostId/blocklists',
    {
      config: { access: 'read' },
      schema: { params: hostParams, response: { 200: okResponse({ blocklists: z.array(blocklistRow) }) } },
    },
    async (req) => {
      getHost(db, req.params.hostId);
      const rows = db.select().from(blocklists).where(eq(blocklists.hostId, req.params.hostId)).all();
      return ok({ blocklists: rows.map(toRow) });
    },
  );

  // Added off: nothing is downloaded until it is turned on
  app.post(
    '/hosts/:hostId/blocklists',
    { config: CHANGE, schema: { params: hostParams, body: blocklistBody, response: { 200: rowResponse } } },
    async (req) => {
      const { hostId } = req.params;
      connector(hostId).assertBlocklists();
      const list = db
        .insert(blocklists)
        .values({ ...req.body, hostId })
        .returning()
        .get();
      audit(req, { action: 'blocklist.create', ok: true, hostId, target: list.name, detail: maskListUrl(list.url) });
      return ok({ blocklist: toRow(list) });
    },
  );

  // On: downloads the list and loads it into the firewall now, then every 6 hours. Off: removes it.
  // Direction: the rules of a loaded list move at once, an unloaded one keeps it for later.
  app.patch(
    '/hosts/:hostId/blocklists/:id',
    { config: CHANGE, schema: { params: listParams, body: blocklistPatch, response: { 200: rowResponse } } },
    async (req) => {
      const { hostId, id } = req.params;
      let list = find(hostId, id);
      idle(id);
      const { enabled, direction } = req.body;
      if (direction !== undefined && direction !== list.direction) {
        const entry = { action: 'blocklist.direction', hostId, target: list.name, detail: direction };
        await audited(db, req, entry, async () => {
          if (list.enabled && enabled !== false) await connector(hostId).setBlocklistDirection(setName(id), direction);
        });
        list = db.update(blocklists).set({ direction }).where(eq(blocklists.id, id)).returning().get() as typeof list;
      }
      if (enabled !== undefined && enabled !== list.enabled) {
        const entry = { action: enabled ? 'blocklist.enable' : 'blocklist.disable', hostId, target: list.name };
        const current = list;
        await audited(db, req, entry, async () => {
          if (enabled) await loadBlocklist(db, connector(hostId), current, [...signedInIps(db), req.ip]);
          else await connector(hostId).dropBlocklist(setName(id));
        });
        list = db.update(blocklists).set({ enabled }).where(eq(blocklists.id, id)).returning().get() as typeof list;
      }
      return ok({ blocklist: toRow(list) });
    },
  );

  app.post(
    '/hosts/:hostId/blocklists/:id/refresh',
    { config: CHANGE, schema: { params: listParams, response: { 200: rowResponse } } },
    async (req) => {
      const { hostId, id } = req.params;
      const list = find(hostId, id);
      // Loading a list that is off would turn it on behind the switch
      if (!list.enabled) throw new AppError('CONFLICT', 'Turn the list on first');
      const loaded = await audited(db, req, { action: 'blocklist.refresh', hostId, target: list.name }, () =>
        loadBlocklist(db, connector(hostId), list, [...signedInIps(db), req.ip]),
      );
      return ok({ blocklist: toRow(loaded) });
    },
  );

  app.delete(
    '/hosts/:hostId/blocklists/:id',
    { config: CHANGE, schema: { params: listParams, response: { 200: okResponse() } } },
    async (req) => {
      const { hostId, id } = req.params;
      const list = find(hostId, id);
      idle(id);
      await audited(db, req, { action: 'blocklist.delete', hostId, target: list.name }, async () => {
        await connector(hostId).dropBlocklist(setName(id));
        db.delete(blocklists).where(eq(blocklists.id, id)).run();
        removeCopy(id);
      });
      return ok();
    },
  );

  // The manual list: same people as a ban (write), tokens included; MCP goes through approvals
  app.get(
    '/hosts/:hostId/blocklists/manual',
    {
      config: { access: 'read' },
      schema: {
        params: hostParams,
        querystring: z.object({ search: z.string().trim().max(64).default('') }),
        response: { 200: okResponse(manualListResult.shape) },
      },
    },
    async (req) => {
      getHost(db, req.params.hostId);
      const { list, entries, total } = manualEntries(db, req.params.hostId, req.query.search);
      return ok({ blocklist: list ? toRow(list) : null, entries, total });
    },
  );

  app.post(
    '/hosts/:hostId/blocklists/manual/entries',
    {
      config: ENTRY_CHANGE,
      schema: { params: hostParams, body: manualAddBody, response: { 200: okResponse(manualAddResult.shape) } },
    },
    async (req) => {
      const { hostId } = req.params;
      const { text, comment, expiresInDays } = req.body;
      const result = await addManualEntries(db, connector(hostId), req, hostId, text, {
        comment: comment || null,
        expiresInDays,
      });
      return ok(result);
    },
  );

  app.delete(
    '/hosts/:hostId/blocklists/manual/entries/:id',
    { config: ENTRY_CHANGE, schema: { params: listParams, response: { 200: okResponse() } } },
    async (req) => {
      await removeManualEntry(db, connector(req.params.hostId), req, req.params.hostId, req.params.id);
      return ok();
    },
  );

  app.get(
    '/hosts/:hostId/ips/:ip/blocklists',
    {
      config: { access: 'read', rateLimit: CLIENT_RATE_LIMIT },
      schema: {
        params: hostParams.extend({ ip: z.union([z.ipv4(), z.ipv6()]) }),
        response: { 200: okResponse(holdingResult.shape) },
      },
    },
    async (req) => ok(await listsHolding(db, connector(req.params.hostId), req.params.hostId, req.params.ip)),
  );
};
