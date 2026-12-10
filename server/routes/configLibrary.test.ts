import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostActions, MachineProfile } from '../../shared/config.ts';
import { AppError } from '../appError.ts';
import { auditLog, hosts } from '../db/schema.ts';
import { buildTestApp, fakeConnector, pw } from '../test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
let app: FastifyInstance;
afterEach(() => app.close());

// Files of each instance, as "dir/name" to content; instance 3 never answers
type Disk = Record<string, string>;

// Per instance: its machine profile, and why fail2ban there would refuse a file (dry run)
type Machines = { profiles?: Record<number, MachineProfile>; refuse?: Record<number, string> };

const profile = (over: Partial<MachineProfile> = {}): MachineProfile => ({
  tools: { iptables: true, ipset: true, nft: true, firewalld: false, ufw: false },
  actions: ['iptables-multiport', 'iptables-ipset-proto6', 'nftables-multiport', 'sendmail'],
  defaults: { banaction: 'iptables-multiport', banactionAllports: null },
  hostFile: null,
  jails: [],
  ...over,
});

async function start(disks: Record<number, Disk>, machines: Machines = {}) {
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
        machineProfile: async () => {
          const found = machines.profiles?.[host.id];
          if (!found) throw new AppError('FORBIDDEN', 'Update this agent');
          return found;
        },
        dryRunConfig: async () => {
          const why = machines.refuse?.[host.id];
          if (why) throw new AppError('VALIDATION', why);
        },
        setHostActions: async (actions: HostActions) => {
          const found = machines.profiles?.[host.id];
          if (!found) throw new AppError('FORBIDDEN', 'Update this agent');
          found.hostFile = actions;
          found.defaults = actions;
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

  it('reaches instances through groups, a member added later included', async () => {
    const send = await start({ 1: { 'jail.d/sshd.local': '[sshd]\nmaxretry = 3\n' } });
    const { template } = await send('POST', '/config/templates', {
      from: { hostId: 1, dir: 'jail.d', name: 'sshd.local' },
    });
    const { group } = await send('POST', '/config/groups', { name: 'nft', hostIds: [2] });
    expect((await send('POST', '/config/groups', { name: 'NFT', hostIds: [] })).code).toBe('CONFLICT');
    const linked = await send('PUT', `/config/templates/${template.id}`, {
      content: template.content,
      hostIds: [1],
      groupIds: [group.id],
    });
    expect(linked.template).toMatchObject({ hostIds: [1], groupIds: [group.id] });
    expect(linked.template.hosts.map((h: { hostId: number }) => h.hostId)).toEqual([1, 2]);

    await send('PUT', `/config/groups/${group.id}`, { name: 'nft', hostIds: [2, 3] });
    const [after] = (await send('GET', '/config/templates')).templates;
    expect(after.hosts.map((h: { hostId: number; state: string }) => [h.hostId, h.state])).toEqual([
      [1, 'same'],
      [2, 'missing'],
      [3, 'unreachable'],
    ]);
    // Pushing to a member is allowed: it is linked through the group
    const pushed = await send('POST', `/config/templates/${template.id}/push`, { hostIds: [2] });
    expect(pushed.results[0]).toMatchObject({ hostId: 2, ok: true });

    expect(await send('DELETE', `/config/groups/${group.id}`)).toEqual({ ok: true });
    const [left] = (await send('GET', '/config/templates')).templates;
    expect(left).toMatchObject({ groupIds: [], hostIds: [1] });
    expect(left.hosts.map((h: { hostId: number }) => h.hostId)).toEqual([1]);
  });

  it('says incompatible where fail2ban would refuse the file or the banaction cannot work', async () => {
    const send = await start(
      { 1: { 'jail.d/sshd.local': '[sshd]\nmaxretry = 3\n' } },
      {
        profiles: {
          1: profile(),
          // No ipset there, and its banaction needs it
          2: profile({
            tools: { iptables: true, ipset: false, nft: true, firewalld: false, ufw: false },
            defaults: { banaction: 'iptables-ipset-proto6[blocktype=DROP]', banactionAllports: null },
            jails: [{ jail: 'nginx', actions: ['iptables-ipset-proto6', 'sendmail'] }],
          }),
        },
        refuse: { 1: 'fail2ban refused the config: Have not found any log file for sshd' },
      },
    );
    const { template } = await send('POST', '/config/templates', {
      from: { hostId: 1, dir: 'jail.d', name: 'sshd.local' },
    });
    const linked = await send('PUT', `/config/templates/${template.id}`, {
      content: template.content,
      hostIds: [1, 2],
    });
    expect(linked.template.hosts).toEqual([
      { hostId: 1, state: 'same', error: null },
      { hostId: 2, state: 'incompatible', error: 'banaction iptables-ipset-proto6 needs ipset, not installed here' },
    ]);

    const { machines } = await send('GET', '/config/machines');
    expect(machines.find((m: { hostId: number }) => m.hostId === 2).problems).toEqual([
      { jail: null, action: 'iptables-ipset-proto6', missing: ['ipset'] },
      { jail: 'nginx', action: 'iptables-ipset-proto6', missing: ['ipset'] },
    ]);
    expect(machines.find((m: { hostId: number }) => m.hostId === 3)).toMatchObject({ profile: null });

    // A change fail2ban on instance 1 would refuse (dry run): incompatible there, not sent
    const changed = await send('PUT', `/config/templates/${template.id}`, {
      content: '[sshd]\nmaxretry = 3\nlogpath = /nowhere\n',
      hostIds: [1, 2],
    });
    expect(changed.template.hosts[0]).toEqual({
      hostId: 1,
      state: 'incompatible',
      error: 'fail2ban refused the config: Have not found any log file for sshd',
    });
    await send('PUT', `/config/templates/${template.id}`, { content: template.content, hostIds: [1, 2] });

    // Its own banaction, set from the library: the template becomes sendable there
    const set = await send('PUT', '/config/machines/2', { banaction: 'nftables-multiport', banactionAllports: null });
    expect(set.machine.problems).toEqual([{ jail: 'nginx', action: 'iptables-ipset-proto6', missing: ['ipset'] }]);
    const [after] = (await send('GET', '/config/templates')).templates;
    expect(after.hosts[1]).toEqual({ hostId: 2, state: 'missing', error: null });
    expect((await send('PUT', '/config/machines/2', { banaction: 'x;rm -rf /', banactionAllports: null })).code).toBe(
      'VALIDATION',
    );
    const audit = app.db
      .select()
      .from(auditLog)
      .all()
      .find((a) => a.action === 'library.hostActions');
    expect(audit).toMatchObject({ ok: true, hostId: 2 });
  });

  it('keeps machine files out of the library', async () => {
    const send = await start({ 1: { 'jail.d/zz-banviewr-host.local': '[DEFAULT]\nbantime = 1h\n' } });
    const res = await send('POST', '/config/templates', {
      from: { hostId: 1, dir: 'jail.d', name: 'zz-banviewr-host.local' },
    });
    expect(res.code).toBe('VALIDATION');
  });
});
