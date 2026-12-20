import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stepAt, totpCode } from '../auth/totp.ts';
import { auditLog, loginChallenges, sessions, users } from '../db/schema.ts';
import { resetPassword } from '../resetPassword.ts';
import { buildTestApp, pw, TEST_ORIGIN } from '../test-utils.ts';

const ADMIN = { username: 'admin', password: pw('totp-admin') };

let app: FastifyInstance;
let cookie: string;

const cookieOf = (res: { cookies: { name: string; value: string }[] }) => {
  const value = res.cookies.find((c) => c.name === 'bvr_session')?.value;
  return value ? `bvr_session=${value}` : null;
};

// The clock stands still in the middle of a 30 s step: "the current code" stays the same code all
// through a test, which would otherwise fail when it crossed a step boundary
beforeEach(async () => {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now - (now % 30_000) + 15_000);
  app = await buildTestApp();
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', headers: TEST_ORIGIN, payload: ADMIN });
  cookie = cookieOf(res) as string;
});
afterEach(async () => {
  await app.close();
  vi.useRealTimers();
});

const send = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, as = cookie) =>
  app.inject({ method, url, headers: { ...TEST_ORIGIN, cookie: as }, payload });
const result = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, as = cookie) =>
  send(method, url, payload, as).then((r) => r.json().result);
const login = (body = ADMIN) =>
  app.inject({ method: 'POST', url: '/api/auth/login', headers: TEST_ORIGIN, payload: body });
const secondStep = (challenge: string, code: string) =>
  app.inject({ method: 'POST', url: '/api/auth/login/code', headers: TEST_ORIGIN, payload: { challenge, code } });

// A code of the step `offset` away from now: each step can be used once, so tests walk forward
const codeAt = (secret: string, offset: number) => totpCode(secret, stepAt(Date.now()) + offset);
const audits = (action: string) =>
  app.db
    .select()
    .from(auditLog)
    .all()
    .filter((e) => e.action === action)
    .map((e) => [e.ok, e.detail]);

// Turns it on for the admin, with the step before now: now and the next one stay free
async function enable() {
  const setup = await result('POST', '/api/auth/totp/setup');
  const { recoveryCodes } = await result('POST', '/api/auth/totp/enable', { code: codeAt(setup.secret, -1) });
  return { secret: setup.secret as string, recoveryCodes: recoveryCodes as string[] };
}

describe('two-factor sign-in', () => {
  it('is set up with a QR code and a first code, and shows recovery codes once', async () => {
    const other = cookieOf(await login()) as string;
    const setup = await result('POST', '/api/auth/totp/setup');
    expect(setup.uri).toContain('otpauth://totp/BanviewR%3Aadmin?secret=');
    expect(setup.qrSvg).toMatch(/^<svg /);
    // Not on until a code proves the app has the secret
    expect((await result('GET', '/api/auth/status')).user.totp).toBe(false);
    expect((await result('POST', '/api/auth/totp/enable', { code: '000000' })).code).toBe('INVALID_CODE');

    const done = await result('POST', '/api/auth/totp/enable', { code: codeAt(setup.secret, 0) });
    expect(done.recoveryCodes).toHaveLength(10);
    expect((await result('GET', '/api/auth/status')).user.totp).toBe(true);
    expect(await result('GET', '/api/auth/totp')).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
    // The session opened with the password alone is signed out
    expect((await result('GET', '/api/auth/sessions', undefined, other)).code).toBe('UNAUTHORIZED');
    expect(audits('auth.totp.enable')).toEqual([
      [false, 'wrong code'],
      [true, null],
    ]);
    // The secret never comes back
    expect((await result('POST', '/api/auth/totp/setup')).code).toBe('CONFLICT');
  });

  it('asks the code after the password, each code once', async () => {
    const { secret } = await enable();
    const first = await login();
    expect(cookieOf(first)).toBeNull();
    const { user, challenge } = first.json().result;
    expect(user).toBeNull();

    const wrong = await secondStep(challenge, '123456');
    expect(wrong.json().result.code).toBe('INVALID_CODE');
    const right = await secondStep(challenge, codeAt(secret, 0));
    expect(right.json().result.user).toMatchObject({ username: 'admin', totp: true });
    expect(cookieOf(right)).not.toBeNull();
    // The challenge is spent, and the same code is refused on a new one
    expect((await secondStep(challenge, codeAt(secret, 0))).json().result.code).toBe('INVALID_CREDENTIALS');
    const again = (await login()).json().result.challenge;
    expect((await secondStep(again, codeAt(secret, 0))).json().result.code).toBe('INVALID_CODE');
    expect(audits('auth.login').map(([, detail]) => detail)).toContain('wrong code');
  });

  it('takes a recovery code once instead of the app', async () => {
    const { recoveryCodes } = await enable();
    const code = (recoveryCodes[0] as string).toUpperCase().replace(/-/g, ' ');
    const challenge = (await login()).json().result.challenge;
    expect(cookieOf(await secondStep(challenge, code))).not.toBeNull();
    expect(audits('auth.login').at(-1)).toEqual([true, 'recovery code']);
    expect(await result('GET', '/api/auth/totp')).toMatchObject({ recoveryCodesLeft: 9 });
    const next = (await login()).json().result.challenge;
    expect((await secondStep(next, code)).json().result.code).toBe('INVALID_CODE');
  });

  it('keeps the secret encrypted in the database', async () => {
    const { secret } = await enable();
    const stored = app.db.select().from(users).get()?.totpSecret;
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain(secret);
  });

  it('still reads a secret written in clear by an older version', async () => {
    const { secret } = await enable();
    app.db.update(users).set({ totpSecret: secret }).run();
    const challenge = (await login()).json().result.challenge;
    expect(cookieOf(await secondStep(challenge, codeAt(secret, 0)))).not.toBeNull();
  });

  it('says the key is lost, locks nobody out for it, and lets a recovery code in to set it up again', async () => {
    const { secret, recoveryCodes } = await enable();
    app.secretKey = Buffer.alloc(32, 9);
    const challenge = (await login()).json().result.challenge;
    for (let i = 0; i < 6; i++) {
      expect((await secondStep(challenge, codeAt(secret, 0))).json().result.code).toBe('TOTP_KEY_LOST');
    }
    // A wrong recovery code still counts
    expect((await secondStep(challenge, 'aaaa-aaaa-aa')).json().result.code).toBe('INVALID_CODE');
    const back = cookieOf(await secondStep(challenge, recoveryCodes[0] as string)) as string;
    expect(back).not.toBeNull();

    // An hour apart from the sign-in limit, the password typed again as the page asks
    await result('POST', '/api/auth/confirm', { password: ADMIN.password }, back);
    const off = await result('POST', '/api/auth/totp/disable', { code: recoveryCodes[1] }, back);
    expect(off).toMatchObject({ ok: true });
    expect(await result('POST', '/api/auth/totp/setup', undefined, back)).toMatchObject({ ok: true });
  });

  it('does not clear wrong codes when a signed-in session confirms its password', async () => {
    await enable();
    const first = (await login()).json().result.challenge;
    for (let i = 0; i < 4; i++) await secondStep(first, '000000');
    expect((await result('POST', '/api/auth/confirm', { password: ADMIN.password })).ok).toBe(true);
    await secondStep(first, '000000');
    expect((await login()).json().result.code).toBe('LOCKED');
  });

  it('drops the challenge after five wrong codes and locks the account like wrong passwords', async () => {
    const { secret } = await enable();
    const challenge = (await login()).json().result.challenge;
    for (let i = 0; i < 5; i++) await secondStep(challenge, '000000');
    expect(app.db.select().from(loginChallenges).all()).toEqual([]);
    // Five failures on the account: locked, even with the password and a good code
    expect((await login()).json().result.code).toBe('LOCKED');
    expect(secret).toBeTruthy();
  });

  it('keeps counting wrong codes when the right password is typed again', async () => {
    await enable();
    const first = (await login()).json().result.challenge;
    for (let i = 0; i < 4; i++) await secondStep(first, '000000');
    const second = (await login()).json().result.challenge;
    await secondStep(second, '000000');
    expect((await login()).json().result.code).toBe('LOCKED');
  });

  it('locks the wrong codes of a signed-in session, whatever the password typed in between', async () => {
    const { secret } = await enable();
    const wrong = () => result('POST', '/api/auth/totp/disable', { code: '000000' });
    for (let i = 0; i < 4; i++) expect((await wrong()).code).toBe('INVALID_CODE');
    expect((await result('POST', '/api/auth/confirm', { password: ADMIN.password })).ok).toBe(true);
    await wrong();
    expect((await result('POST', '/api/auth/totp/disable', { code: codeAt(secret, 1) })).code).toBe('LOCKED');
  });

  it('locks the password change after five wrong current passwords', async () => {
    const change = (currentPassword: string) =>
      result('POST', '/api/auth/password', { currentPassword, newPassword: pw('totp-next') });
    for (let i = 0; i < 5; i++) expect((await change(pw(`wrong-${i}`))).code).toBe('INVALID_CREDENTIALS');
    expect((await change(ADMIN.password)).code).toBe('LOCKED');
  });

  it('is turned off or gets new recovery codes only with a code', async () => {
    const { secret, recoveryCodes } = await enable();
    expect((await result('POST', '/api/auth/totp/recovery-codes', { code: '000000' })).code).toBe('INVALID_CODE');
    const fresh = await result('POST', '/api/auth/totp/recovery-codes', { code: codeAt(secret, 0) });
    expect(fresh.recoveryCodes).toHaveLength(10);
    expect(fresh.recoveryCodes).not.toContain(recoveryCodes[0]);

    expect((await result('POST', '/api/auth/totp/disable', { code: codeAt(secret, 1) })).ok).toBe(true);
    expect((await result('GET', '/api/auth/status')).user.totp).toBe(false);
    const back = await login();
    expect(back.json().result.user).toMatchObject({ username: 'admin' });
    expect(cookieOf(back)).not.toBeNull();
  });

  it('can be reset by an admin for someone else, or from the command line', async () => {
    await send('POST', '/api/users', { username: 'bob', password: pw('bob-first'), role: 'operator' });
    const bob = app.db.select().from(users).where(eq(users.username, 'bob')).get() as typeof users.$inferSelect;
    app.db
      .update(users)
      .set({ totpSecret: 'JBSWY3DPEHPK3PXP', totpEnabledAt: new Date() })
      .where(eq(users.id, bob.id))
      .run();
    const admin = app.db.select().from(users).where(eq(users.username, 'admin')).get();

    expect((await result('DELETE', `/api/users/${admin?.id}/totp`)).code).toBe('CONFLICT');
    expect((await result('DELETE', `/api/users/${bob.id}/totp`)).user).toMatchObject({ username: 'bob', totp: false });
    expect(app.db.select().from(sessions).where(eq(sessions.userId, bob.id)).all()).toEqual([]);
    expect(audits('user.totp.reset')).toEqual([[true, null]]);

    const { secret } = await enable();
    const reset = await resetPassword(app.db, 'admin');
    expect(reset?.hadTwoFactor).toBe(true);
    const after = app.db.select().from(users).where(eq(users.username, 'admin')).get();
    expect(after).toMatchObject({ totpSecret: null, totpEnabledAt: null });
    expect(secret).toBeTruthy();
  });
});
