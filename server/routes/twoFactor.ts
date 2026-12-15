import { eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { secondFactor, totpSetup, totpStatus } from '../../shared/auth.ts';
import { audit } from '../audit.ts';
import { assertUnlocked, clearFailures, codeKey, MAX_FAILURES, recordFailure } from '../auth/bruteForce.ts';
import { deleteUserSessions } from '../auth/sessions.ts';
import { newTotpSecret, otpauthUri, qrSvg, verifyTotp } from '../auth/totp.ts';
import {
  checkSecondFactor,
  hasTwoFactor,
  recoveryCodesLeft,
  removeTwoFactor,
  replaceRecoveryCodes,
} from '../auth/twoFactor.ts';
import { users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { ok } from '../http.ts';

// The signed-in user's own two-factor sign-in, from Preferences. API tokens never reach it.
const OWN = { access: 'read', sessionOnly: true, rateLimit: { max: 10, timeWindow: '1 minute' } } as const;
// Changes that weaken or reset it also need the password typed in the last minutes
const SENSITIVE = { ...OWN, recentAuth: true } as const;

const codeBody = z.object({ code: secondFactor });
const recoveryCodesResponse = okResponse({ recoveryCodes: z.array(z.string()) });

export const twoFactorRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  function me(req: FastifyRequest) {
    const p = req.principal;
    const user = p?.kind === 'user' ? db.select().from(users).where(eq(users.id, p.id)).get() : undefined;
    if (!user || p?.kind !== 'user') throw new AppError('UNAUTHORIZED', 'Authentication required');
    return { user, sessionId: p.sessionId };
  }

  // A code from the app or a recovery code, before turning it off or replacing the recovery codes
  function proveSecondFactor(req: FastifyRequest, user: typeof users.$inferSelect, code: string, action: string) {
    if (!hasTwoFactor(user)) throw new AppError('CONFLICT', 'Two-factor sign-in is off');
    const key = codeKey(user.username, req.ip);
    assertUnlocked(db, key);
    if (!checkSecondFactor(db, user, code)) {
      recordFailure(db, key, MAX_FAILURES.pair);
      audit(req, { action, ok: false, detail: 'wrong code' });
      throw new AppError('INVALID_CODE', 'Wrong or expired code');
    }
    clearFailures(db, key);
  }

  app.get('/auth/totp', { config: OWN, schema: { response: { 200: okResponse(totpStatus.shape) } } }, async (req) => {
    const { user } = me(req);
    return ok({ enabled: hasTwoFactor(user), recoveryCodesLeft: recoveryCodesLeft(db, user.id) });
  });

  // Step 1: a new secret, shown as a QR code. It only counts once a first code proves the app has it.
  app.post(
    '/auth/totp/setup',
    { config: SENSITIVE, schema: { response: { 200: okResponse(totpSetup.shape) } } },
    async (req) => {
      const { user } = me(req);
      if (hasTwoFactor(user)) throw new AppError('CONFLICT', 'Two-factor sign-in is already on');
      const secret = newTotpSecret();
      db.update(users).set({ totpSecret: secret, totpLastStep: null }).where(eq(users.id, user.id)).run();
      const uri = otpauthUri(user.username, secret);
      return ok({ secret, uri, qrSvg: qrSvg(uri) });
    },
  );

  // Step 2: the first code from the app turns it on. The recovery codes are shown this once; other
  // sessions, opened with the password alone, are signed out.
  app.post(
    '/auth/totp/enable',
    { config: OWN, schema: { body: codeBody, response: { 200: recoveryCodesResponse } } },
    async (req) => {
      const { user, sessionId } = me(req);
      if (hasTwoFactor(user)) throw new AppError('CONFLICT', 'Two-factor sign-in is already on');
      if (!user.totpSecret) throw new AppError('CONFLICT', 'Start the setup first');
      const step = verifyTotp(user.totpSecret, req.body.code, null);
      if (step === null) {
        audit(req, { action: 'auth.totp.enable', ok: false, detail: 'wrong code' });
        throw new AppError('INVALID_CODE', 'Wrong or expired code');
      }
      db.update(users).set({ totpEnabledAt: new Date(), totpLastStep: step }).where(eq(users.id, user.id)).run();
      const recoveryCodes = replaceRecoveryCodes(db, user.id);
      deleteUserSessions(db, user.id, sessionId);
      audit(req, { action: 'auth.totp.enable', ok: true });
      return ok({ recoveryCodes });
    },
  );

  app.post(
    '/auth/totp/disable',
    { config: SENSITIVE, schema: { body: codeBody, response: { 200: okResponse() } } },
    async (req) => {
      const { user } = me(req);
      proveSecondFactor(req, user, req.body.code, 'auth.totp.disable');
      removeTwoFactor(db, user.id);
      audit(req, { action: 'auth.totp.disable', ok: true });
      return ok();
    },
  );

  app.post(
    '/auth/totp/recovery-codes',
    { config: SENSITIVE, schema: { body: codeBody, response: { 200: recoveryCodesResponse } } },
    async (req) => {
      const { user } = me(req);
      proveSecondFactor(req, user, req.body.code, 'auth.totp.recovery');
      const recoveryCodes = replaceRecoveryCodes(db, user.id);
      audit(req, { action: 'auth.totp.recovery', ok: true });
      return ok({ recoveryCodes });
    },
  );
};
