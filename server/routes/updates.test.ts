import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNewer, parseVersion } from '../../shared/updates.ts';
import { buildTestApp, pw } from '../test-utils.ts';
import { LATEST_URL, resetUpdateCheck } from '../updateCheck.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
let app: FastifyInstance;
let cookie: string;
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ tag_name: 'v99.1.2' }));

beforeEach(async () => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  resetUpdateCheck();
  app = await buildTestApp();
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('updates-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await app.close();
});

const call = async (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
  (await app.inject({ method, url, headers: { ...ORIGIN, cookie }, payload })).json().result;

describe('update check', () => {
  it('compares release versions only', () => {
    expect(isNewer('0.52.0', '0.51.9')).toBe(true);
    expect(isNewer('v1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.51.4', '0.51.4')).toBe(false);
    expect(isNewer('0.51.3', '0.51.4')).toBe(false);
    expect(parseVersion('v1.0.0-rc.1')).toBeNull();
  });

  it('asks nothing until an admin turns it on', async () => {
    expect((await call('GET', '/api/updates')).status).toMatchObject({ enabled: false, latest: null, newer: false });
    await call('POST', '/api/updates/check');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks GitHub once turned on, the link built from the tag', async () => {
    const { status } = await call('PUT', '/api/updates', { enabled: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(LATEST_URL);
    expect(status).toMatchObject({
      enabled: true,
      latest: '99.1.2',
      newer: true,
      url: 'https://github.com/Erreur32/BanviewR/releases/tag/v99.1.2',
      error: null,
    });
    // Off again: nothing shown
    expect((await call('PUT', '/api/updates', { enabled: false })).status).toMatchObject({
      latest: null,
      newer: false,
    });
  });

  it('keeps the version seen before when a check fails, and says why', async () => {
    await call('PUT', '/api/updates', { enabled: true });
    fetchMock.mockResolvedValueOnce(Response.json({ tag_name: '<script>' }));
    expect((await call('POST', '/api/updates/check')).status).toMatchObject({
      latest: '99.1.2',
      error: 'Unexpected answer',
    });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await call('POST', '/api/updates/check')).status.error).toBe('HTTP 403');
  });
});
