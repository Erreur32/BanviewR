import { eq, like } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiTokens, auditLog, sessions } from '../db/schema.ts';
import { buildTestApp, fakeConnector, pw, TEST_ORIGIN } from '../test-utils.ts';

let app: FastifyInstance;
let cookie: string;
afterEach(() => app.close());

const ban = vi.fn(async (_jail: string, _target: string) => {});
async function start() {
  ban.mockClear();
  app = await buildTestApp({ connect: () => fakeConnector({ ban }) });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: TEST_ORIGIN,
    payload: { username: 'admin', password: pw('token-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
}
const send = async (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: object) =>
  (await app.inject({ method, url, headers, ...(payload && { payload }) })).json().result;
const newToken = async (body: object) =>
  (await send('POST', '/api/tokens', { ...TEST_ORIGIN, cookie }, { name: 'script', ...body })).secret as string;
const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` });
const traces = () => app.db.select().from(auditLog).where(like(auditLog.action, 'token.%ed')).all();

describe('tokens refused or used past their rights', () => {
  it('traces an unknown, a revoked and an expired token once, never the secret', async () => {
    await start();
    const wrong = `bvr_${'x'.repeat(43)}`;
    for (let i = 0; i < 5; i++) expect((await send('GET', '/api/hosts', bearer(wrong))).code).toBe('UNAUTHORIZED');
    const secret = await newToken({ scopes: ['read'] });
    const mine = eq(apiTokens.name, 'script');
    app.db
      .update(apiTokens)
      .set({ expiresAt: new Date(1000) })
      .where(mine)
      .run();
    await send('GET', '/api/hosts', bearer(secret));
    app.db.update(apiTokens).set({ revokedAt: new Date() }).where(mine).run();
    await send('GET', '/api/hosts', bearer(secret));
    await send('GET', '/api/hosts', bearer(secret));
    expect(traces().map((t) => [t.action, t.actorName, t.detail, t.ok])).toEqual([
      ['token.refused', 'unknown', 'unknown', false],
      ['token.refused', 'script', 'expired', false],
      ['token.refused', 'script', 'revoked', false],
    ]);
    const log = JSON.stringify(app.db.select().from(auditLog).all());
    expect(log).not.toContain(secret);
    expect(log).not.toContain(wrong);
  });

  it('takes the secret of an agent, on its own public routes, for no API token', async () => {
    await start();
    await send('POST', '/api/agents/enroll', bearer('wrong-code'), {});
    await send('GET', '/api/health', bearer('agent-secret'));
    expect(traces()).toEqual([]);
  });

  it('traces a read token that tries to ban, and one that leaves its instances', async () => {
    await start();
    const headers = bearer(await newToken({ scopes: ['read'], hostIds: [1] }));
    const target = { target: '203.0.113.7' };
    expect((await send('POST', '/api/hosts/1/jails/sshd/ban', headers, target)).code).toBe('FORBIDDEN');
    expect((await send('GET', '/api/hosts/2/bans', headers)).code).toBe('FORBIDDEN');
    expect(ban).not.toHaveBeenCalled();
    expect(traces().map((t) => [t.action, t.target])).toEqual([
      ['token.denied', 'POST /api/hosts/:hostId/jails/:jail/ban'],
      ['token.denied', 'GET /api/hosts/:hostId/bans'],
    ]);
  });
});

describe('bans by a token', () => {
  it('never cut off the LAN, this machine or a signed-in user, by any route', async () => {
    await start();
    app.db.update(sessions).set({ ip: '198.51.100.20' }).run();
    const headers = bearer(await newToken({ scopes: ['write'] }));
    const jail = '/api/hosts/1/jails/sshd';
    for (const target of ['192.168.1.1', '10.0.0.0/8', '172.17.0.1', 'fd00::1', '198.51.100.0/24']) {
      expect((await send('POST', `${jail}/ban`, headers, { target })).code).toBe('FORBIDDEN');
      const { failed } = await send('POST', `${jail}/ban-many`, headers, { targets: [target] });
      expect(failed).toHaveLength(1);
      const everywhere = { target, on: [{ hostId: 1, jail: 'sshd' }] };
      expect((await send('POST', '/api/all/ban', headers, everywhere)).results[0].code).toBe('FORBIDDEN');
    }
    expect(ban).not.toHaveBeenCalled();
    expect((await send('POST', `${jail}/ban`, headers, { target: '203.0.113.7' })).ok).toBe(true);
    // A person still may ban a machine of the LAN
    expect((await send('POST', `${jail}/ban`, { ...TEST_ORIGIN, cookie }, { target: '192.168.1.50' })).ok).toBe(true);
    expect(ban.mock.calls.map((c) => c[1])).toEqual(['203.0.113.7', '192.168.1.50']);
  });
});
