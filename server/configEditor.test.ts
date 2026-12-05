import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditLog } from './db/schema.ts';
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
});
