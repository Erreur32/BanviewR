import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../appError.ts';
import { auditLog, hosts } from '../db/schema.ts';
import { buildTestApp, fakeConnector, pw } from '../test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
let app: FastifyInstance;
afterEach(() => app.close());

// Files of each instance, as "dir/name" to content; instance 3 never answers
type Disk = Record<string, string>;

async function start(disks: Record<number, Disk>) {
  app = await buildTestApp({
    connect: (host) => {
      const disk = disks[host.id] ?? {};
      return fakeConnector({
        configFiles: async () => {
          if (host.id === 3) throw new AppError('UNAVAILABLE', 'Agent not connected');
          return {
            files: Object.keys(disk).map((path) => {
              const [dir, name] = path.split('/') as ['jail.d' | 'filter.d', string];
              return { dir, name, size: 1, editable: name.endsWith('.local') };
            }),
            writable: ['jail.d', 'filter.d'],
          };
        },
        readConfigFile: async (dir, name) => disk[`${dir}/${name}`] ?? '',
        writeConfigFile: async (dir, name, content) => {
          if (host.id === 3) throw new AppError('UNAVAILABLE', 'Agent not connected');
          disk[`${dir}/${name}`] = content ?? '';
        },
      });
    },
  });
  for (const name of ['B', 'C']) {
    app.db
      .insert(hosts)
      .values({ name, mode: 'external', socketPath: `/tmp/${name}`, dbPath: '', confPath: '' })
      .run();
  }
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('library-admin') },
  });
  const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  return (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url: `/api${url}`, headers: { ...ORIGIN, cookie }, payload }).then((r) => r.json().result);
}

describe('config library', () => {
  it('keeps a file, shows where copies differ, pushes it and takes a copy back', async () => {
    const disks: Record<number, Disk> = {
      1: { 'jail.d/sshd.local': '[sshd]\nmaxretry = 3\n' },
      2: { 'jail.d/sshd.local': '[sshd]\nmaxretry = 5\n' },
    };
    const send = await start(disks);
    const { template } = await send('POST', '/config/templates', {
      from: { hostId: 1, dir: 'jail.d', name: 'sshd.local' },
    });
    expect(template).toMatchObject({ dir: 'jail.d', name: 'sshd.local', hosts: [{ hostId: 1, state: 'same' }] });
    expect(
      (await send('POST', '/config/templates', { from: { hostId: 2, dir: 'jail.d', name: 'sshd.local' } })).code,
    ).toBe('CONFLICT');

    const linked = await send('PUT', `/config/templates/${template.id}`, {
      content: template.content,
      hostIds: [1, 2, 3],
    });
    expect(linked.template.hosts.map((h: { hostId: number; state: string }) => [h.hostId, h.state])).toEqual([
      [1, 'same'],
      [2, 'differs'],
      [3, 'unreachable'],
    ]);

    const pushed = await send('POST', `/config/templates/${template.id}/push`, { hostIds: [2, 3] });
    expect(
      pushed.results.map((r: { hostId: number; ok: boolean; code: string | null }) => [r.hostId, r.ok, r.code]),
    ).toEqual([
      [2, true, null],
      [3, false, 'UNAVAILABLE'],
    ]);
    expect(disks[2]?.['jail.d/sshd.local']).toBe('[sshd]\nmaxretry = 3\n');

    // A change made on B is the one to keep
    disks[2] = { 'jail.d/sshd.local': '[sshd]\nmaxretry = 4\n' };
    const pulled = await send('POST', `/config/templates/${template.id}/pull`, { hostId: 2 });
    expect(pulled.template.content).toBe('[sshd]\nmaxretry = 4\n');
    expect(pulled.template.hosts.find((h: { hostId: number }) => h.hostId === 1).state).toBe('differs');

    expect(await send('DELETE', `/config/templates/${template.id}`)).toEqual({ ok: true });
    expect((await send('GET', '/config/templates')).templates).toEqual([]);
    // The files stay on the instances
    expect(disks[1]?.['jail.d/sshd.local']).toBe('[sshd]\nmaxretry = 3\n');
    const actions = app.db
      .select()
      .from(auditLog)
      .all()
      .filter((a) => a.action.startsWith('library.'))
      .map((a) => `${a.action}:${a.ok}`);
    expect(actions).toEqual([
      'library.create:true',
      'library.update:true',
      'library.push:true',
      'library.push:false',
      'library.pull:true',
      'library.delete:true',
    ]);
  });

  it('never keeps what the editor could not write, and pushes only to linked instances', async () => {
    const send = await start({
      1: {
        'jail.d/act.local': '[web]\naction = iptables[name=x]\n',
        'filter.d/web.conf': '[Definition]\nfailregex = ^x <HOST>$\n',
      },
    });
    expect(
      (await send('POST', '/config/templates', { from: { hostId: 1, dir: 'jail.d', name: 'act.local' } })).code,
    ).toBe('VALIDATION');
    const { template } = await send('POST', '/config/templates', {
      from: { hostId: 1, dir: 'filter.d', name: 'web.conf' },
    });
    // A .conf filter is kept as the .local of the same name, missing until pushed
    expect(template).toMatchObject({ name: 'web.local', hosts: [{ hostId: 1, state: 'missing' }] });
    const refused = await send('POST', `/config/templates/${template.id}/push`, { hostIds: [2] });
    expect(refused.results[0]).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(
      (await send('PUT', `/config/templates/${template.id}`, { content: '[Bad]\nx = 1\n', hostIds: [1] })).code,
    ).toBe('VALIDATION');
  });
});
