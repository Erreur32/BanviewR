import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigFile } from '../shared/config.ts';
import type { JailStatus } from '../shared/fail2ban.ts';
import { auditLog } from './db/schema.ts';
import { filterFile, jailFile } from './jailCreate.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const idle = { currentlyFailed: 0, totalFailed: 0, currentlyBanned: 0, totalBanned: 0, fileList: '', bannedIps: [] };
const file = (dir: ConfigFile['dir'], name: string): ConfigFile => ({ dir, name, size: 1, editable: false });

describe('jail files', () => {
  it('writes one failregex per line and only the settings given', () => {
    expect(filterFile('Failed for <HOST>\n\n  Bad user from <HOST>  ')).toContain(
      'failregex = Failed for <HOST>\n            Bad user from <HOST>\nignoreregex =\n',
    );
    const text = jailFile({
      name: 'app',
      failregex: 'x',
      logpath: '/var/log/app/*.log',
      port: 'http,https',
      maxretry: 3,
    });
    expect(text).toContain(
      '[app]\nenabled = true\nfilter = app\nlogpath = /var/log/app/*.log\nport = http,https\nmaxretry = 3\n',
    );
    expect(text).not.toContain('bantime');
  });
});

describe('jail creation', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  afterEach(() => app.close());

  async function start(startsJail: boolean) {
    const jails: JailStatus[] = [{ name: 'sshd', ...idle }];
    const written: [string, string, string | null][] = [];
    const writeConfigFile = vi.fn(async (dir: string, name: string, content: string | null) => {
      // The filter line of a jail file, '' for a filter file, null for a file set aside
      const filterLine = content === null ? null : (content.split('\n').find((l) => l.startsWith('filter')) ?? '');
      written.push([dir, name, filterLine]);
      if (startsJail && dir === 'jail.d' && content) jails.push({ name: name.replace('.local', ''), ...idle });
    });
    app = await buildTestApp({
      connect: () =>
        fakeConnector({
          listJails: async () => jails,
          jailConfigs: async () => [],
          configFiles: async () => ({
            files: [file('filter.d', 'sshd.conf'), file('jail.d', 'old.local')],
            writable: ['jail.d', 'filter.d'],
          }),
          writeConfigFile,
        }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('create-admin') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const create = (payload: object) =>
      app
        .inject({ method: 'POST', url: '/api/hosts/1/jails', headers: { ...ORIGIN, cookie }, payload })
        .then((r) => r.json().result);
    return { create, written };
  }

  it('writes the filter then the jail, refuses a name taken or a filter missing', async () => {
    const { create, written } = await start(true);
    expect(await create({ name: 'app', failregex: 'Failed for <HOST>', logpath: '/var/log/app.log' })).toEqual({
      ok: true,
    });
    expect(written).toEqual([
      ['filter.d', 'app.local', ''],
      ['jail.d', 'app.local', 'filter = app'],
    ]);
    expect((await create({ name: 'old', filter: 'sshd', logpath: '/var/log/auth.log' })).code).toBe('CONFLICT');
    expect((await create({ name: 'web', filter: 'nginx', logpath: '/var/log/x.log' })).code).toBe('NOT_FOUND');
    expect((await create({ name: 'web', filter: 'sshd', failregex: 'x', logpath: '/x' })).ok).toBe(false);
    expect((await create({ name: 'web', filter: 'sshd', logpath: 'relative.log' })).ok).toBe(false);
    const audit = app.db
      .select()
      .from(auditLog)
      .all()
      .filter((a) => a.action === 'jail.create');
    expect(audit.map((a) => [a.target, a.detail, a.ok])).toEqual([['app', 'new filter', true]]);
  });

  it('sets both files aside when fail2ban does not start the jail', async () => {
    const { create, written } = await start(false);
    const result = await create({ name: 'app', failregex: 'Failed for <HOST>', logpath: '/var/log/app.log' });
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(written.map(([dir, , content]) => [dir, content === null])).toEqual([
      ['filter.d', false],
      ['jail.d', false],
      ['jail.d', true],
      ['filter.d', true],
    ]);
  });
});

describe('jail source', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  afterEach(() => app.close());

  it("writes BanviewR's drop-in through the config path, refuses an unknown jail or filter", async () => {
    const writeConfigFile = vi.fn(async () => {});
    app = await buildTestApp({
      connect: () =>
        fakeConnector({
          jailConfigs: async () => [
            { name: 'sshd', enabled: true, filter: 'sshd', bantime: 600, findtime: 600, maxretry: 5 },
          ],
          configFiles: async () => ({
            files: [file('filter.d', 'sshd.conf'), file('jail.d', 'zz-banviewr.local')],
            writable: ['jail.d', 'filter.d'],
          }),
          readConfigFile: async () => '[sshd]\nbantime = 600\n',
          writeConfigFile,
        }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('source-admin') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const patch = (jail: string, payload: object) =>
      app
        .inject({ method: 'PATCH', url: `/api/hosts/1/jails/${jail}/source`, headers: { ...ORIGIN, cookie }, payload })
        .then((r) => r.json().result);

    expect(await patch('sshd', { port: 'ssh,2222', logpath: '/var/log/auth.log' })).toEqual({ ok: true });
    expect(writeConfigFile).toHaveBeenCalledWith(
      'jail.d',
      'zz-banviewr.local',
      '[sshd]\nbantime = 600\nlogpath = /var/log/auth.log\nport = ssh,2222\n',
      expect.any(String),
    );
    expect((await patch('nope', { port: 'ssh' })).code).toBe('NOT_FOUND');
    expect((await patch('sshd', { filter: 'nginx' })).code).toBe('NOT_FOUND');
    expect((await patch('sshd', { port: '22 -j ACCEPT' })).ok).toBe(false);
    expect(writeConfigFile).toHaveBeenCalledOnce();
  });
});
