import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, banEvents } from '../db/schema.ts';
import { clearFaviconCache, getFavicon } from '../favicons.ts';
import { buildTestApp, pw, TEST_ORIGIN } from '../test-utils.ts';

const ICON = 'data:image/png;base64,iVBORw==';
let app: FastifyInstance;
let cookie: string;

beforeEach(async () => {
  app = await buildTestApp();
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: TEST_ORIGIN,
    payload: { username: 'admin', password: pw('favicons-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  app.db
    .insert(banEvents)
    .values({
      hostId: 1,
      jail: 'nginx',
      ip: '203.0.113.1',
      bannedAt: 1000,
      bantime: 600,
      failures: 3,
      domain: 'cloud.example.fr',
    })
    .run();
  // Already in the cache: no test reaches the network
  await getFavicon('cloud.example.fr', async () => ICON);
});
afterEach(async () => {
  clearFaviconCache();
  await app.close();
});

const call = async (method: 'GET' | 'PUT', url: string, payload?: object) =>
  (await app.inject({ method, url, headers: { ...TEST_ORIGIN, cookie }, payload })).json().result;

describe('site icon routes', () => {
  it('gives nothing until an admin turns them on', async () => {
    expect(await call('GET', '/api/favicons')).toMatchObject({ enabled: false });
    expect(await call('GET', '/api/favicons/cloud.example.fr')).toMatchObject({ dataUri: null });
  });

  it('gives the icon of a site in the history once on, and audits the switch', async () => {
    expect(await call('PUT', '/api/favicons', { enabled: true })).toMatchObject({ enabled: true });
    expect(await call('GET', '/api/favicons/cloud.example.fr')).toMatchObject({ dataUri: ICON });
    expect(
      app.db
        .select()
        .from(auditLog)
        .all()
        .some((e) => e.action === 'favicons.fetch'),
    ).toBe(true);
  });

  it('never fetches a site the history does not name, nor an address', async () => {
    await call('PUT', '/api/favicons', { enabled: true });
    expect(await call('GET', '/api/favicons/other.example.com')).toMatchObject({ dataUri: null });
    expect(await call('GET', '/api/favicons/127.0.0.1')).toMatchObject({ ok: false, code: 'VALIDATION' });
  });
});
