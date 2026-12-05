import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeoDbStatus } from '../shared/geoip.ts';
import { auditLog } from './db/schema.ts';
import { countByPlace, memoized, openGeoIp } from './geoip.ts';
import { checkGeoIpUpdate, resetGeoIpTries, updateDue } from './geoipUpdates.ts';
import { buildTestApp, pw } from './test-utils.ts';

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('geoip', () => {
  it('answers nothing without databases', () => {
    dir = mkdtempSync(join(tmpdir(), 'geoip-'));
    const geo = openGeoIp(dir);
    expect(geo.locate('203.0.113.1')).toBeNull();
    expect(geo.status().map((s) => [s.kind, s.loaded, s.error])).toEqual([
      ['country', false, null],
      ['asn', false, null],
      ['city', false, null],
    ]);
  });

  it('reports a file it cannot read instead of failing', () => {
    dir = mkdtempSync(join(tmpdir(), 'geoip-'));
    writeFileSync(join(dir, 'country.mmdb'), 'not a database');
    const geo = openGeoIp(dir);
    const [country] = geo.status();
    expect(country?.loaded).toBe(false);
    expect(country?.error).toBeTruthy();
    expect(geo.locate('203.0.113.1')).toBeNull();
  });
});

describe('geoip routes', () => {
  const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };

  it('downloads only for a signed-in admin, with an audit entry', async () => {
    const geo = { ...openGeoIp(null), download: vi.fn(async () => {}) };
    const app = await buildTestApp({ geo });
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('geoip-admin') },
    });
    const cookie = `bvr_session=${setup.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const asAdmin = (method: 'GET' | 'POST', url: string, payload?: object) =>
      app.inject({ method, url, headers: { ...ORIGIN, cookie }, payload }).then((r) => r.json().result);

    expect((await asAdmin('GET', '/api/geoip')).databases).toHaveLength(3);

    const { secret } = await asAdmin('POST', '/api/tokens', { name: 't', scopes: ['admin'] });
    const byToken = await app.inject({
      method: 'POST',
      url: '/api/geoip/download',
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(byToken.json().result).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(geo.download).not.toHaveBeenCalled();

    expect((await asAdmin('POST', '/api/geoip/download')).ok).toBe(true);
    expect(geo.download).toHaveBeenCalledOnce();
    const actions = app.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => e.action);
    expect(actions).toContain('geoip.download');
    await app.close();
  });

  it('updates by itself only when ticked, a DB-IP file is due, and not twice a week', async () => {
    const old = new Date(Date.now() - 40 * 86400_000).toISOString();
    let databases: GeoDbStatus[] = [
      { kind: 'country', loaded: true, type: 'DBIP-Country-Lite', builtAt: old, error: null },
      { kind: 'asn', loaded: true, type: 'DBIP-ASN-Lite', builtAt: old, error: null },
    ];
    const geo = { ...openGeoIp(null), status: () => databases, download: vi.fn(async () => {}) };
    const app = await buildTestApp({ geo });
    resetGeoIpTries();
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('geoip-auto') },
    });
    const cookie = `bvr_session=${setup.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const put = (enabled: boolean) =>
      app
        .inject({ method: 'PUT', url: '/api/geoip/auto-update', headers: { ...ORIGIN, cookie }, payload: { enabled } })
        .then((r) => r.json().result);

    // Off by default: nothing leaves
    expect(await checkGeoIpUpdate(app)).toBe(false);
    expect((await put(true)).autoUpdate).toBe(true);
    expect(await checkGeoIpUpdate(app)).toBe(true);
    expect(geo.download).toHaveBeenCalledOnce();
    // Failed or not, a week before asking again
    expect(await checkGeoIpUpdate(app, Date.now() + 86400_000)).toBe(false);
    expect(await checkGeoIpUpdate(app, Date.now() + 8 * 86400_000)).toBe(true);

    // A recent file, or one put there by hand from elsewhere, is left alone
    resetGeoIpTries();
    databases = databases.map((d) => ({ ...d, builtAt: new Date().toISOString() }));
    expect(await checkGeoIpUpdate(app)).toBe(false);
    databases = databases.map((d) => ({ ...d, builtAt: old, type: 'GeoLite2-Country' }));
    expect(await checkGeoIpUpdate(app)).toBe(false);

    expect((await put(false)).autoUpdate).toBe(false);
    expect(
      app.db
        .select()
        .from(auditLog)
        .all()
        .map((e) => [e.action, e.detail]),
    ).toEqual(
      expect.arrayContaining([
        ['geoip.autoupdate', 'on'],
        ['geoip.download', 'automatic'],
        ['geoip.autoupdate', 'off'],
      ]),
    );
    await app.close();
  });
});

describe('city database', () => {
  const recent = new Date().toISOString();
  const base: GeoDbStatus[] = [
    { kind: 'country', loaded: true, type: 'DBIP-Country-Lite', builtAt: recent, error: null },
    { kind: 'asn', loaded: true, type: 'DBIP-ASN-Lite', builtAt: recent, error: null },
  ];

  it('is not asked for until an admin has it, then kept fresh', () => {
    expect(updateDue([...base, { kind: 'city', loaded: false, type: null, builtAt: null, error: null }])).toBe(false);
    const old = new Date(Date.now() - 40 * 86400_000).toISOString();
    expect(
      updateDue([...base, { kind: 'city', loaded: true, type: 'DBIP-City-Lite', builtAt: old, error: null }]),
    ).toBe(true);
  });

  it('groups banned addresses by place, one lookup per address', () => {
    const locate = vi.fn((ip: string) =>
      ip === '192.0.2.9'
        ? null
        : { country: 'FR', asn: null, org: null, city: 'Paris', lat: 48.86 + (ip.endsWith('1') ? 0 : 0.01), lon: 2.35 },
    );
    const once = memoized(locate);
    const counts = [
      { ip: '203.0.113.1', count: 3 },
      { ip: '203.0.113.2', count: 2 },
      { ip: '192.0.2.9', count: 7 },
    ];
    expect(countByPlace(once, counts)).toEqual([
      { lat: 48.9, lon: 2.4, city: 'Paris', country: 'FR', bans: 5, ips: 2 },
    ]);
    countByPlace(once, counts);
    expect(locate).toHaveBeenCalledTimes(3);
  });
});
