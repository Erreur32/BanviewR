import { afterEach, describe, expect, it } from 'vitest';
import { auditLog } from '../db/schema.ts';
import { buildTestApp, pw, TEST_ORIGIN } from '../test-utils.ts';

let app: Awaited<ReturnType<typeof buildTestApp>>;
afterEach(() => app.close());

const PROXY = '192.0.2.150';

// The address a failed sign-in is logged and counted with
async function seenAs(trustProxy: string, remoteAddress: string, headers: Record<string, string>) {
  app = await buildTestApp({}, { trustProxy });
  await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { ...TEST_ORIGIN, ...headers },
    payload: { username: 'ghost', password: pw('wrong-password') },
    remoteAddress,
  });
  return app.db.select().from(auditLog).get()?.ip;
}

describe("the client's address", () => {
  it('is read from the right, up to the first hop that is not a declared proxy', async () => {
    const forwarded = { 'x-forwarded-for': `203.0.113.66, 198.51.100.7, ${PROXY}` };
    expect(await seenAs(PROXY, PROXY, forwarded)).toBe('198.51.100.7');
  });

  it('ignores the header of a peer that is not a declared proxy', async () => {
    expect(await seenAs('loopback', PROXY, { 'x-forwarded-for': '203.0.113.66' })).toBe(PROXY);
  });

  it('never reads X-Real-IP nor CF-Connecting-IP, even from a declared proxy', async () => {
    const others = { 'x-real-ip': '203.0.113.66', 'cf-connecting-ip': '203.0.113.67' };
    expect(await seenAs(PROXY, PROXY, others)).toBe(PROXY);
  });
});
