import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from './appError.ts';
import { auditLog, hosts } from './db/schema.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
let app: FastifyInstance;
afterEach(() => app.close());

describe('config editor routes', () => {
  it('serves admins in a session only, and audits every write', async () => {
    const writeConfigFile = vi.fn(async () => {});
    app = await buildTestApp({
      connect: () =>
        fakeConnector({
          configFiles: async () => ({ files: [], writable: ['jail.d'] }),
          readConfigFile: async () => '[sshd]\n',
          writeConfigFile,
        }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('config-admin') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const send = (
      method: 'GET' | 'PUT' | 'POST' | 'DELETE',
      url: string,
      payload?: object,
      headers: object = { cookie },
    ) =>
      app
        .inject({ method, url: `/api${url}`, headers: { ...ORIGIN, ...headers }, payload })
        .then((r) => r.json().result);

    expect(await send('GET', '/hosts/1/config/files')).toMatchObject({ writable: ['jail.d'] });
    expect(await send('GET', '/hosts/1/config/file?dir=jail.d&name=mine.local')).toMatchObject({ content: '[sshd]\n' });
    expect((await send('GET', '/hosts/1/config/file?dir=jail.d&name=..%2Fshadow')).code).toBe('VALIDATION');

    const body = { dir: 'jail.d', name: 'mine.local', content: '[sshd]\nmaxretry = 3\n' };
    expect((await send('PUT', '/hosts/1/config/file', body)).ok).toBe(true);
    expect(writeConfigFile).toHaveBeenCalledWith('jail.d', 'mine.local', body.content, 'user admin from 127.0.0.1');
    expect((await send('PUT', '/hosts/1/config/file', { ...body, name: 'jail.conf', dir: '' })).code).toBe('FORBIDDEN');
    expect((await send('PUT', '/hosts/1/config/file', { ...body, dir: 'action.d' })).code).toBe('VALIDATION');
    expect((await send('DELETE', '/hosts/1/config/file?dir=jail.d&name=mine.local')).ok).toBe(true);
    expect(writeConfigFile).toHaveBeenLastCalledWith('jail.d', 'mine.local', null, 'user admin from 127.0.0.1');

    const { secret } = await send('POST', '/tokens', { name: 'full', scopes: ['admin'] });
    const asToken = await send('GET', '/hosts/1/config/files', undefined, { authorization: `Bearer ${secret}` });
    expect(asToken.code).toBe('FORBIDDEN');

    const audits = app.db
      .select()
      .from(auditLog)
      .all()
      .filter((a) => a.action.startsWith('config.'))
      .map((a) => [a.action, a.target, a.ok]);
    expect(audits).toEqual([
      ['config.write', 'jail.d/mine.local', true],
      ['config.write', '/jail.conf', false],
      ['config.remove', 'jail.d/mine.local', true],
    ]);
  });

  it('makes jail.local and a .conf filter editable, in one write each', async () => {
    const writeConfigFiles = vi.fn(async () => {});
    const writeConfigFile = vi.fn(async () => {});
    app = await buildTestApp({
      connect: () =>
        fakeConnector({
          configFiles: async () => ({
            files: [
              { dir: '', name: 'jail.local', size: 1, editable: false },
              { dir: 'jail.d', name: 'web.local', size: 1, editable: true },
              { dir: 'filter.d', name: 'custom.conf', size: 1, editable: false },
              { dir: 'filter.d', name: 'taken.conf', size: 1, editable: false },
              { dir: 'filter.d', name: 'taken.local', size: 1, editable: true },
            ],
            writable: ['jail.d', 'filter.d'],
          }),
          readConfigFile: async (_dir, name) =>
            name === 'jail.local'
              ? '[sshd]\nmaxretry = 3\naction = x\n\n[web]\nmaxretry = 4\n\n[nginx]\nbantime = 1h\n'
              : '[Definition]\nfailregex = ^x <HOST>$\n',
          writeConfigFiles,
          writeConfigFile,
        }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('config-admin') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const post = (url: string, payload: object) =>
      app
        .inject({ method: 'POST', url: `/api${url}`, headers: { ...ORIGIN, cookie }, payload })
        .then((r) => r.json().result);

    const plan = await post('/hosts/1/config/split-jail-local', { apply: false });
    expect(plan.written).toEqual([]);
    expect(plan.jails.map((j: { jail: string; skipped: string | null }) => [j.jail, j.skipped])).toEqual([
      ['sshd', null],
      ['web', 'EXISTS'],
      ['nginx', null],
    ]);
    expect(writeConfigFiles).not.toHaveBeenCalled();

    expect((await post('/hosts/1/config/split-jail-local', { apply: true, jails: ['sshd'] })).written).toEqual([
      'sshd.local',
    ]);
    expect(writeConfigFiles).toHaveBeenCalledWith(
      'jail.d',
      [{ name: 'sshd.local', content: expect.stringMatching(/\[sshd\]\nmaxretry = 3\n$/) }],
      'user admin from 127.0.0.1',
    );

    expect(await post('/hosts/1/config/filter-local', { name: 'custom.conf' })).toMatchObject({ name: 'custom.local' });
    expect(writeConfigFile).toHaveBeenCalledWith(
      'filter.d',
      'custom.local',
      expect.stringContaining('failregex = ^x <HOST>$'),
      'user admin from 127.0.0.1',
    );
    expect((await post('/hosts/1/config/filter-local', { name: 'taken.conf' })).code).toBe('CONFLICT');
    expect((await post('/hosts/1/config/filter-local', { name: 'custom.local' })).code).toBe('VALIDATION');
  });

  it('copies a jail file to other instances, with the filters they lack', async () => {
    type File = { dir: '' | 'jail.d' | 'filter.d'; name: string; size: number; editable: boolean };
    const f = (dir: File['dir'], name: string): File => ({ dir, name, size: 1, editable: name.endsWith('.local') });
    // 1 holds the jail and its filters; 2 has sshd.conf already; 3 has the jail file already
    const listings: Record<number, File[]> = {
      1: [f('jail.d', 'web.local'), f('filter.d', 'web-bad.conf'), f('filter.d', 'sshd.conf')],
      2: [f('filter.d', 'sshd.conf')],
      3: [f('jail.d', 'web.local')],
    };
    const writes: string[] = [];
    app = await buildTestApp({
      connect: (host) =>
        fakeConnector({
          configFiles: async () => ({ files: listings[host.id] ?? [], writable: ['jail.d', 'filter.d'] }),
          readConfigFile: async (_dir, name) =>
            name === 'web.local'
              ? '[web]\nenabled = true\nfilter = web-bad[mode=x]\n\n[ssh2]\nfilter = sshd\n'
              : `# ${name}\n`,
          writeConfigFiles: async (dir, files) => {
            for (const file of files) writes.push(`${host.id}:${dir}/${file.name}=${file.content}`);
          },
          writeConfigFile: async (dir, name) => {
            if (host.id === 4) throw new AppError('VALIDATION', 'fail2ban refused the config');
            writes.push(`${host.id}:${dir}/${name}`);
          },
        }),
    });
    for (const name of ['B', 'C', 'D']) {
      app.db
        .insert(hosts)
        .values({ name, mode: 'external', socketPath: `/tmp/${name}`, dbPath: '', confPath: '' })
        .run();
    }
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('config-admin') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const copy = (payload: object) =>
      app
        .inject({ method: 'POST', url: '/api/config/copy', headers: { ...ORIGIN, cookie }, payload })
        .then((r) => r.json().result);

    const { results } = await copy({
      from: { hostId: 1, dir: 'jail.d', name: 'web.local' },
      to: [1, 2, 3, 4],
      overwrite: false,
      filters: true,
    });
    expect(
      results.map((r: { hostId: number; ok: boolean; written: string[]; code: string | null }) => [
        r.hostId,
        r.ok,
        r.written,
        r.code,
      ]),
    ).toEqual([
      [2, true, ['filter.d/web-bad.local', 'jail.d/web.local'], null],
      [3, false, [], 'CONFLICT'],
      // The filter went in, the jail file was refused there
      [4, false, ['filter.d/web-bad.local', 'filter.d/sshd.local'], 'VALIDATION'],
    ]);
    expect(writes).toContain('2:filter.d/web-bad.local=# web-bad.conf\n');
    expect(writes).not.toContain('2:filter.d/sshd.local=# sshd.conf\n');
    expect(writes).toContain('2:jail.d/web.local');

    const again = await copy({
      from: { hostId: 1, dir: 'jail.d', name: 'web.local' },
      to: [3],
      overwrite: true,
      filters: false,
    });
    expect(again.results[0]).toMatchObject({ ok: true, written: ['jail.d/web.local'] });
    // Two writes on B, two on D, one more on C; the refused copy wrote nothing
    expect(
      app.db
        .select()
        .from(auditLog)
        .all()
        .filter((a) => a.action === 'config.copy').length,
    ).toBe(5);
  });
});
