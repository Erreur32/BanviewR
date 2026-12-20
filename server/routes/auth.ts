import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiResponse, okResponse } from '../../shared/api.ts';
import {
  authStatus,
  credentials,
  loginCode,
  loginResult,
  password,
  sessionId,
  sessionRow,
  timezone,
  userInfo,
} from '../../shared/auth.ts';
import { audit } from '../audit.ts';
import { clearSessionCookie, setSessionCookie } from '../auth/access.ts';
import {
  beginAttempt,
  beginProof,
  type Counter,
  clearFailures,
  ipKey,
  MAX_FAILURES,
  pairKey,
  refundAttempt,
  userKey,
} from '../auth/bruteForce.ts';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import {
  confirmSession,
  createSession,
  deleteSession,
  deleteUserSessions,
  purgeExpiredSessions,
} from '../auth/sessions.ts';
import {
  checkSecondFactor,
  createChallenge,
  endChallenge,
  failChallenge,
  findChallenge,
  hasTwoFactor,
  totpKeyLost,
} from '../auth/twoFactor.ts';
import { toUserInfo } from '../auth/userInfo.ts';
import { usernameIs } from '../db/queries.ts';
import { apiTokens, sessions, users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { ok } from '../http.ts';

// Stricter than the global limit, on top of the per-account lockout
const AUTH_RATE_LIMIT = { max: 10, timeWindow: '1 minute' };

const signedIn = okResponse({ user: userInfo });

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  // Both factors proven (or the password alone, without two-factor): a session, the old one replaced
  function openSession(req: FastifyRequest, reply: FastifyReply, user: typeof users.$inferSelect, detail?: string) {
    db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id)).run();
    purgeExpiredSessions(db);
    if (req.principal?.kind === 'user') deleteSession(db, req.principal.sessionId);
    setSessionCookie(req, reply, createSession(db, user.id, req.ip, req.headers['user-agent'] ?? ''));
    audit(req, { action: 'auth.login', ok: true, detail, actor: { type: 'user', id: user.id, name: user.username } });
  }

  // Counted as failed before anything is checked (refunded when right), or refused: locked by too many
  // wrong passwords or codes, on the account or from this address
  function startAttempt(req: FastifyRequest, keys: Counter[], name: string, id: number | null) {
    const locked = beginAttempt(db, keys);
    if (!locked) return;
    audit(req, { action: 'auth.login', ok: false, detail: 'locked', actor: { type: 'user', id, name } });
    const minutes = Math.ceil((locked.getTime() - Date.now()) / 60000);
    throw new AppError('LOCKED', `Too many failed attempts, retry in ${minutes} min`);
  }
  const loginKeys = (req: FastifyRequest, username: string): Counter[] => [
    [pairKey(username, req.ip), MAX_FAILURES.pair],
    [ipKey(req.ip), MAX_FAILURES.ip],
    [userKey(username), MAX_FAILURES.user],
  ];
  // Only once fully signed in: with two-factor, the right password alone must not reset the count of wrong
  // codes. The address keeps its own count, or any account would let it guess the others without end.
  const signInDone = (req: FastifyRequest, username: string) => {
    refundAttempt(db, [[ipKey(req.ip), MAX_FAILURES.ip]]);
    clearFailures(db, pairKey(username, req.ip));
    clearFailures(db, userKey(username));
  };
  // The password typed again by someone signed in, same lockout as signing in. Returns its hash.
  async function provePassword(
    req: FastifyRequest,
    who: { id: number; name: string },
    typed: string,
    action: 'auth.password' | 'auth.confirm',
  ) {
    const counters: Counter[] = [[pairKey(who.name, req.ip), MAX_FAILURES.pair]];
    beginProof(db, counters);
    const hash = db.select().from(users).where(eq(users.id, who.id)).get()?.passwordHash;
    if (!(await verifyPassword(hash, typed))) {
      audit(req, { action, ok: false, detail: 'wrong password' });
      throw new AppError('INVALID_CREDENTIALS', 'Wrong password');
    }
    // Given back, not cleared: this count also holds the wrong codes typed at sign-in
    refundAttempt(db, counters);
    return hash;
  }
  const userCount = () => db.select({ n: count() }).from(users).get()?.n ?? 0;

  app.get(
    '/auth/status',
    { config: { access: 'public' }, schema: { response: { 200: apiResponse(authStatus) } } },
    async (req) => {
      const p = req.principal;
      const me = p?.kind === 'user' ? db.select().from(users).where(eq(users.id, p.id)).get() : undefined;
      return ok({ setupRequired: userCount() === 0, user: me ? toUserInfo(me) : null });
    },
  );

  // Creates the first admin, refused once any account exists
  app.post(
    '/auth/setup',
    {
      config: { access: 'public', rateLimit: AUTH_RATE_LIMIT },
      schema: { body: credentials, response: { 200: signedIn } },
    },
    async (req, reply) => {
      const passwordHash = await hashPassword(req.body.password);
      const user = db.transaction((tx) => {
        if ((tx.select({ n: count() }).from(users).get()?.n ?? 0) > 0) return null;
        return tx.insert(users).values({ username: req.body.username, passwordHash, role: 'admin' }).returning().get();
      });
      if (!user) throw new AppError('CONFLICT', 'Setup is already done');

      setSessionCookie(req, reply, createSession(db, user.id, req.ip, req.headers['user-agent'] ?? ''));
      audit(req, { action: 'auth.setup', ok: true, actor: { type: 'user', id: user.id, name: user.username } });
      return ok({ user: toUserInfo(user) });
    },
  );

  app.post(
    '/auth/login',
    {
      config: { access: 'public', rateLimit: AUTH_RATE_LIMIT },
      schema: {
        body: z.object({ username: z.string().max(64), password: z.string().max(256) }),
        response: { 200: okResponse(loginResult.shape) },
      },
    },
    async (req, reply) => {
      const { username } = req.body;
      const keys = loginKeys(req, username);
      const actor = { type: 'user' as const, id: null, name: username };
      startAttempt(req, keys, username, null);

      const user = db.select().from(users).where(usernameIs(username)).get();
      const valid = await verifyPassword(user?.passwordHash, req.body.password);
      if (!user || !valid) {
        audit(req, { action: 'auth.login', ok: false, detail: 'invalid credentials', actor });
        throw new AppError('INVALID_CREDENTIALS', 'Invalid username or password');
      }

      // Told only to someone who knows the password
      if (user.disabledAt) {
        refundAttempt(db, keys);
        audit(req, { action: 'auth.login', ok: false, detail: 'disabled', actor: { ...actor, id: user.id } });
        throw new AppError('ACCOUNT_DISABLED', 'This account is disabled');
      }
      // Two-factor: the password alone opens nothing, the code comes next with this challenge
      if (hasTwoFactor(user)) {
        refundAttempt(db, keys);
        audit(req, {
          action: 'auth.login',
          ok: true,
          detail: 'password, code pending',
          actor: { ...actor, id: user.id },
        });
        return ok({ user: null, challenge: createChallenge(db, user.id) });
      }
      signInDone(req, username);
      openSession(req, reply, user);
      return ok({ user: toUserInfo(user), challenge: null });
    },
  );

  // Second step: the code from the app, or a recovery code. Wrong codes count like wrong passwords.
  app.post(
    '/auth/login/code',
    {
      config: { access: 'public', rateLimit: AUTH_RATE_LIMIT },
      schema: { body: loginCode, response: { 200: signedIn } },
    },
    async (req, reply) => {
      const challenge = findChallenge(db, req.body.challenge);
      const user = challenge && db.select().from(users).where(eq(users.id, challenge.userId)).get();
      if (!challenge || !user) throw new AppError('INVALID_CREDENTIALS', 'Sign-in expired, type your password again');
      const keys = loginKeys(req, user.username);
      if (user.disabledAt) {
        endChallenge(db, challenge.id);
        throw new AppError('ACCOUNT_DISABLED', 'This account is disabled');
      }
      startAttempt(req, keys, user.username, user.id);

      const actor = { type: 'user' as const, id: user.id, name: user.username };
      const proof = checkSecondFactor(db, app.secretKey, user, req.body.code);
      if (proof === 'unreadable') {
        refundAttempt(db, keys);
        audit(req, { action: 'auth.login', ok: false, detail: 'two-factor secret unreadable', actor });
        throw totpKeyLost();
      }
      if (!proof) {
        failChallenge(db, challenge);
        audit(req, { action: 'auth.login', ok: false, detail: 'wrong code', actor });
        throw new AppError('INVALID_CODE', 'Wrong or expired code');
      }
      endChallenge(db, challenge.id);
      signInDone(req, user.username);
      openSession(req, reply, user, proof === 'recovery' ? 'recovery code' : 'code');
      return ok({ user: toUserInfo(user) });
    },
  );

  app.patch(
    '/auth/preferences',
    {
      config: { access: 'read', sessionOnly: true },
      schema: { body: z.object({ timezone }), response: { 200: signedIn } },
    },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
      const user = db.update(users).set({ timezone: req.body.timezone }).where(eq(users.id, p.id)).returning().get();
      return ok({ user: toUserInfo(user) });
    },
  );

  app.post(
    '/auth/logout',
    {
      config: { access: 'read', sessionOnly: true, passwordPending: true },
      schema: { response: { 200: okResponse() } },
    },
    async (req, reply) => {
      if (req.principal?.kind === 'user') deleteSession(db, req.principal.sessionId);
      clearSessionCookie(reply);
      return ok();
    },
  );

  // Signs out every other session of the user
  app.post(
    '/auth/password',
    {
      config: { access: 'read', sessionOnly: true, passwordPending: true, rateLimit: AUTH_RATE_LIMIT },
      schema: {
        body: z.object({
          currentPassword: z.string().max(256),
          newPassword: password,
          // The API tokens this person created stop working too: a password that leaked may have
          // been used to make one
          revokeTokens: z.boolean().default(false),
        }),
        response: { 200: okResponse({ revokedTokens: z.number().int() }) },
      },
    },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
      const currentHash = await provePassword(req, p, req.body.currentPassword, 'auth.password');
      // The password an admin chose must really go
      if (await verifyPassword(currentHash, req.body.newPassword)) {
        throw new AppError('CONFLICT', 'The new password must differ from the current one');
      }
      const passwordHash = await hashPassword(req.body.newPassword);
      db.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, p.id)).run();
      deleteUserSessions(db, p.id, p.sessionId);
      confirmSession(db, p.sessionId);
      const revokedTokens = req.body.revokeTokens
        ? db
            .update(apiTokens)
            .set({ revokedAt: new Date() })
            .where(and(eq(apiTokens.createdBy, p.id), isNull(apiTokens.revokedAt)))
            .run().changes
        : 0;
      audit(req, {
        action: 'auth.password',
        ok: true,
        ...(revokedTokens && { detail: `${revokedTokens} tokens revoked` }),
      });
      return ok({ revokedTokens });
    },
  );

  // Types the password again before a sensitive admin change, same lockout as signing in
  app.post(
    '/auth/confirm',
    {
      config: { access: 'read', sessionOnly: true, rateLimit: AUTH_RATE_LIMIT },
      schema: { body: z.object({ password: z.string().max(256) }), response: { 200: okResponse() } },
    },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
      await provePassword(req, p, req.body.password, 'auth.confirm');
      confirmSession(db, p.sessionId);
      audit(req, { action: 'auth.confirm', ok: true });
      return ok();
    },
  );

  // The signed-in user's own sessions, to sign out a forgotten browser
  app.get(
    '/auth/sessions',
    {
      config: { access: 'read', sessionOnly: true },
      schema: { response: { 200: okResponse({ sessions: z.array(sessionRow) }) } },
    },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
      const rows = db.select().from(sessions).where(eq(sessions.userId, p.id)).orderBy(desc(sessions.createdAt)).all();
      return ok({
        sessions: rows.map((r) => ({
          id: r.id,
          ip: r.ip,
          userAgent: r.userAgent,
          createdAt: r.createdAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
          current: r.id === p.sessionId,
        })),
      });
    },
  );

  app.delete(
    '/auth/sessions/:id',
    {
      config: { access: 'read', sessionOnly: true },
      schema: { params: z.object({ id: sessionId }), response: { 200: okResponse() } },
    },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
      // Only one of your own: someone else's id finds nothing
      const gone = db
        .delete(sessions)
        .where(and(eq(sessions.id, req.params.id), eq(sessions.userId, p.id)))
        .returning({ id: sessions.id })
        .get();
      if (!gone) throw new AppError('NOT_FOUND', 'Session not found');
      audit(req, { action: 'auth.session.revoke', ok: true, detail: gone.id === p.sessionId ? 'current' : 'other' });
      return ok();
    },
  );

  app.post(
    '/auth/sessions/revoke-others',
    { config: { access: 'read', sessionOnly: true }, schema: { response: { 200: okResponse() } } },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
      deleteUserSessions(db, p.id, p.sessionId);
      audit(req, { action: 'auth.session.revoke', ok: true, detail: 'others' });
      return ok();
    },
  );
};
