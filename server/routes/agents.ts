import { and, eq, gt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import pkg from '../../package.json' with { type: 'json' };
import { agentAutoUpdateBody, agentBody, enrollResult, olderThan } from '../../shared/agents.ts';
import { okResponse } from '../../shared/api.ts';
import { hostRow } from '../../shared/hosts.ts';
import { updateAgent } from '../agentUpdates.ts';
import { audit } from '../audit.ts';
import { newSecret, sha256 } from '../auth/crypto.ts';
import { getHost } from '../db/queries.ts';
import { agents, hosts } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { ADMIN_SESSION, hostParams, ok } from '../http.ts';
import { assertFree, toHostRow } from './hosts.ts';

const ENROLL_TTL_MS = 15 * 60_000;
// Enrolment codes and agent secrets look different from API tokens, so a mixed-up paste fails at once
const CODE_PREFIX = 'bvre_';
const SECRET_PREFIX = 'bvra_';

// Adding an agent lets a machine feed this server: a signed-in admin who just typed their password
const SENSITIVE = { ...ADMIN_SESSION, recentAuth: true, rateLimit: { max: 10, timeWindow: '1 minute' } } as const;
// Public routes an attacker can hit: codes and secrets are 256-bit random, the limits keep logs quiet.
// Only wrong ones count by address: they must never hold back a right one sent from the same address.
const WRONG_CODE_LIMIT = { max: 5, timeWindow: '1 minute' };
const WRONG_SECRET_LIMIT = { max: 20, timeWindow: '1 minute' };
// A known agent that connects in a loop, counted on its own
const AGENT_LIMIT = { max: 20, timeWindow: '1 minute' };

const codeResponse = { code: z.string(), expiresAt: z.string() };
const AGENT_ACTOR = { type: 'system', id: null, name: 'agent' } as const;

const bearer = (req: FastifyRequest, prefix: string) => {
  const header = req.headers.authorization ?? '';
  const value = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return value.startsWith(prefix) ? value : null;
};

export const agentRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const wrongCode = app.createRateLimit(WRONG_CODE_LIMIT);
  const wrongSecret = app.createRateLimit(WRONG_SECRET_LIMIT);
  const connecting = new WeakMap<FastifyRequest, { hostId: number; secretHash: string }>();
  const ownLimit = app.createRateLimit({
    ...AGENT_LIMIT,
    keyGenerator: (req) => `agent:${connecting.get(req)?.hostId}`,
  });
  const exceeded = async (limit: typeof wrongCode, req: FastifyRequest) => {
    const state = await limit(req);
    return !state.isAllowed && state.isExceeded;
  };

  // A new code replaces the pending one, the enrolled secret stays valid until the code is used
  function newCode(hostId: number) {
    const code = CODE_PREFIX + newSecret();
    const expiresAt = new Date(Date.now() + ENROLL_TTL_MS);
    db.update(agents)
      .set({ enrollHash: sha256(code), enrollExpiresAt: expiresAt })
      .where(eq(agents.hostId, hostId))
      .run();
    return { code, expiresAt: expiresAt.toISOString() };
  }

  app.post(
    '/agents',
    {
      config: SENSITIVE,
      schema: { body: agentBody, response: { 200: okResponse({ host: hostRow, ...codeResponse }) } },
    },
    async (req) => {
      assertFree(db, { name: req.body.name, socketPath: '' });
      const host = db.transaction((tx) => {
        const row = tx
          .insert(hosts)
          .values({ name: req.body.name, mode: 'agent', socketPath: '', dbPath: '', confPath: '' })
          .returning()
          .get();
        tx.insert(agents).values({ hostId: row.id }).run();
        return row;
      });
      const code = newCode(host.id);
      audit(req, { action: 'agent.create', ok: true, hostId: host.id, target: host.name });
      return ok({ host: await toHostRow(app, host), ...code });
    },
  );

  // For the Add an agent window: the https port for agents reached by IP, and the fingerprint they pin
  app.get(
    '/agents/tls',
    {
      config: ADMIN_SESSION,
      schema: {
        response: { 200: okResponse({ tls: z.object({ port: z.number(), fingerprint: z.string() }).nullable() }) },
      },
    },
    async () => ok({ tls: app.agentTls ?? null }),
  );

  app.post(
    '/agents/:hostId/code',
    {
      config: SENSITIVE,
      schema: { params: hostParams, response: { 200: okResponse(codeResponse) } },
    },
    async (req) => {
      const host = getHost(db, req.params.hostId);
      if (host.mode !== 'agent') throw new AppError('BAD_REQUEST', 'This instance has no agent');
      const code = newCode(host.id);
      audit(req, { action: 'agent.code', ok: true, hostId: host.id, target: host.name });
      return ok(code);
    },
  );

  // Updates to this server's version, when the agent is behind: on its own when it connects and
  // every hour (agentUpdates.ts), only once its machine allows it too (AGENT_AUTO_UPDATE)
  app.put(
    '/agents/:hostId/auto-update',
    {
      config: SENSITIVE,
      schema: { params: hostParams, body: agentAutoUpdateBody, response: { 200: okResponse() } },
    },
    async (req) => {
      const host = getHost(db, req.params.hostId);
      if (host.mode !== 'agent') throw new AppError('BAD_REQUEST', 'This instance has no agent');
      const { enabled } = req.body;
      db.update(agents).set({ autoUpdate: enabled }).where(eq(agents.hostId, host.id)).run();
      audit(req, {
        action: 'agent.autoUpdate',
        ok: true,
        hostId: host.id,
        target: host.name,
        detail: enabled ? 'on' : 'off',
      });
      if (enabled) void updateAgent(app, host.id);
      return ok({});
    },
  );

  // "Update now": started here, the download takes a while on the agent's side; its outcome shows on
  // the Instances page (updatedTo or updateError)
  app.post(
    '/agents/:hostId/update',
    {
      config: SENSITIVE,
      schema: { params: hostParams, response: { 200: okResponse({ version: z.string() }) } },
    },
    async (req) => {
      const host = getHost(db, req.params.hostId);
      if (host.mode !== 'agent') throw new AppError('BAD_REQUEST', 'This instance has no agent');
      const presence = app.agents.online(host.id);
      if (!presence) throw new AppError('UNAVAILABLE', 'Agent not connected');
      if (!presence.autoUpdate) {
        throw new AppError('FORBIDDEN', 'AGENT_AUTO_UPDATE is off on the agent: run its installer with --auto-update');
      }
      if (!olderThan(presence.version, pkg.version)) throw new AppError('CONFLICT', 'Agent already up to date');
      audit(req, { action: 'agent.update', ok: true, hostId: host.id, target: host.name, detail: pkg.version });
      void updateAgent(app, host.id, true).catch(() => undefined);
      return ok({ version: pkg.version });
    },
  );

  // Cuts an agent off without removing its instance: its secret and any pending code stop working,
  // its connection closes as refused (the agent then removes its blocklists from its machine), the
  // history and lists stay here. A new code brings it back.
  app.post(
    '/agents/:hostId/revoke',
    {
      config: SENSITIVE,
      schema: { params: hostParams, response: { 200: okResponse() } },
    },
    async (req) => {
      const host = getHost(db, req.params.hostId);
      if (host.mode !== 'agent') throw new AppError('BAD_REQUEST', 'This instance has no agent');
      db.update(agents)
        .set({ secretHash: null, enrollHash: null, enrollExpiresAt: null, revokedAt: new Date() })
        .where(eq(agents.hostId, host.id))
        .run();
      app.agents.disconnect(host.id);
      audit(req, { action: 'agent.revoke', ok: true, hostId: host.id, target: host.name });
      return ok({});
    },
  );

  // The agent trades its one-time code for its own secret. The code comes as a Bearer header:
  // no cookie, no body, nothing a browser would send on its own.
  app.post(
    '/agents/enroll',
    {
      config: { access: 'public', rateLimit: false },
      schema: { response: { 200: okResponse(enrollResult.shape) } },
    },
    async (req) => {
      const code = bearer(req, CODE_PREFIX);
      const row =
        code &&
        db
          .select()
          .from(agents)
          .where(and(eq(agents.enrollHash, sha256(code)), gt(agents.enrollExpiresAt, new Date())))
          .get();
      if (!row) {
        if (await exceeded(wrongCode, req)) throw new AppError('RATE_LIMITED', 'Too many requests, retry later');
        audit(req, { action: 'agent.enroll', ok: false, actor: AGENT_ACTOR, detail: 'Unknown or expired code' });
        throw new AppError('UNAUTHORIZED', 'Unknown or expired enrolment code');
      }
      const secret = SECRET_PREFIX + newSecret();
      db.update(agents)
        .set({
          secretHash: sha256(secret),
          enrollHash: null,
          enrollExpiresAt: null,
          enrolledAt: new Date(),
          revokedAt: null,
        })
        .where(eq(agents.hostId, row.hostId))
        .run();
      // An agent enrolled before with the old secret is cut off
      app.agents.disconnect(row.hostId);
      const host = getHost(db, row.hostId);
      audit(req, { action: 'agent.enroll', ok: true, actor: AGENT_ACTOR, hostId: host.id, target: host.name });
      return ok({ hostId: host.id, secret });
    },
  );

  // The agent's connection. The secret is checked before the upgrade: a wrong one gets a plain 401.
  const hostOfSecret = (secretHash: string) =>
    db.select({ hostId: agents.hostId }).from(agents).where(eq(agents.secretHash, secretHash)).get()?.hostId;
  app.get(
    '/agents/connect',
    {
      websocket: true,
      config: { access: 'public', rateLimit: false },
      preValidation: async (req, reply) => {
        const secret = bearer(req, SECRET_PREFIX);
        const secretHash = secret && sha256(secret);
        const hostId = secretHash ? hostOfSecret(secretHash) : undefined;
        if (!secretHash || hostId === undefined) {
          return reply.code((await exceeded(wrongSecret, req)) ? 429 : 401).send();
        }
        connecting.set(req, { hostId, secretHash });
        if (await exceeded(ownLimit, req)) return reply.code(429).send();
      },
    },
    (socket, req) => {
      const agent = connecting.get(req);
      if (!agent) return socket.close(4001, 'Unknown agent');
      app.agents.accept(agent.hostId, req.ip, socket, () => hostOfSecret(agent.secretHash) === agent.hostId);
    },
  );
};
