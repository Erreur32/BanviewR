import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JailSettings, Loglevel } from '../shared/fail2ban.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import {
  OVERRIDES_FILE,
  parseFilterTest,
  parseIgnoreList,
  readJailConfigs,
  writeJailOverrides,
} from './connectors/jailConfig.ts';
import { auditLog, timedUnbans } from './db/schema.ts';
import { endTimedBans } from './jailSettings.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const SETTINGS: JailSettings = { bantime: 3600, findtime: 600, maxretry: 5, ignoreip: ['127.0.0.0/8', '::1'] };
const idle = { currentlyFailed: 0, totalFailed: 0, currentlyBanned: 0, totalBanned: 0, fileList: '' };

let app: FastifyInstance;
let cookie: string;

async function start(overrides: Partial<Fail2banConnector>) {
  app = await buildTestApp({
    connect: () =>
      fakeConnector({
        jail: async (name) => ({ name, ...idle, bannedIps: [] }),
        jailSettings: async () => SETTINGS,
        bansSince: async () => [],
        ...overrides,
      }),
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('settings-admin') },
  });
  cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
}
afterEach(() => app.close());

const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object, headers: object = { cookie }) =>
  app.inject({ method, url: `/api${url}`, headers: { ...ORIGIN, ...headers }, payload }).then((r) => r.json().result);
const audits = (action: string) =>
  app.db
    .select()
    .from(auditLog)
    .all()
    .filter((a) => a.action === action)
    .map((a) => [a.target, a.detail, a.ok]);

describe('jail settings', () => {
  it('reads what fail2ban runs with, and changes it as an admin only', async () => {
    const setJailSettings = vi.fn(async () => ({ persisted: true }));
    await start({ setJailSettings, configWritable: async () => true });
    expect(await send('GET', '/hosts/1/jails/sshd/settings')).toMatchObject({ settings: SETTINGS, persistable: true });

    const change = { bantime: 86400, maxretry: 3, ignoreipAdd: ['203.0.113.0/24'], ignoreipRemove: ['::1'] };
    expect(await send('PATCH', '/hosts/1/jails/sshd/settings', change)).toMatchObject({ persisted: true });
    expect(setJailSettings).toHaveBeenCalledWith('sshd', change, 'user admin from 127.0.0.1');
    expect(audits('jail.settings')).toEqual([
      ['sshd', 'bantime 86400, maxretry 3, ignoreip +203.0.113.0/24 -::1', true],
    ]);

    expect((await send('PATCH', '/hosts/1/jails/sshd/settings', {})).code).toBe('VALIDATION');
    expect((await send('PATCH', '/hosts/1/jails/sshd/settings', { bantime: 0 })).code).toBe('VALIDATION');
    expect((await send('PATCH', '/hosts/1/jails/sshd/settings', { ignoreipAdd: ['nope'] })).code).toBe('VALIDATION');

    const { secret } = await send('POST', '/tokens', { name: 'ops', scopes: ['write'] });
    const asOperator = await send(
      'PATCH',
      '/hosts/1/jails/sshd/settings',
      { maxretry: 2 },
      { authorization: `Bearer ${secret}` },
    );
    expect(asOperator.code).toBe('FORBIDDEN');
    expect(setJailSettings).toHaveBeenCalledTimes(1);
  });

  it('unbans every address of a jail at once', async () => {
    const unbanMany = vi.fn(async () => {});
    await start({
      unbanMany,
      jail: async (name) => ({ name, ...idle, bannedIps: ['203.0.113.7', '198.51.100.0/24'] }),
    });
    expect(await send('POST', '/hosts/1/jails/sshd/unban-all')).toMatchObject({ unbanned: 2 });
    expect(unbanMany).toHaveBeenCalledWith('sshd', ['203.0.113.7', '198.51.100.0/24'], 'user admin from 127.0.0.1');
    expect(audits('jail.unbanall')).toEqual([['sshd', '2 addresses', true]]);
  });

  it('bans for a chosen time shorter than the bantime, then unbans', async () => {
    const ban = vi.fn(async () => {});
    const unban = vi.fn(async () => {});
    await start({ ban, unban });
    const tooLong = await send('POST', '/hosts/1/jails/sshd/ban', { target: '203.0.113.7', duration: 7200 });
    expect(tooLong.code).toBe('VALIDATION');
    expect(ban).not.toHaveBeenCalled();

    expect((await send('POST', '/hosts/1/jails/sshd/ban', { target: '203.0.113.7', duration: 600 })).ok).toBe(true);
    expect(ban).toHaveBeenCalledTimes(1);
    expect(app.db.select().from(timedUnbans).all()).toMatchObject([{ jail: 'sshd', target: '203.0.113.7' }]);

    // Not due yet: nothing happens
    await endTimedBans(app);
    expect(unban).not.toHaveBeenCalled();
    app.db
      .update(timedUnbans)
      .set({ unbanAt: new Date(Date.now() - 1000) })
      .run();
    await endTimedBans(app);
    expect(unban).toHaveBeenCalledWith('sshd', '203.0.113.7', 'system from system');
    expect(app.db.select().from(timedUnbans).all()).toEqual([]);

    // Unbanned by hand before its time: the planned unban goes
    await send('POST', '/hosts/1/jails/sshd/ban', { target: '203.0.113.8', duration: 600 });
    await send('POST', '/hosts/1/jails/sshd/unban', { target: '203.0.113.8' });
    expect(app.db.select().from(timedUnbans).all()).toEqual([]);
  });
});

describe('filter test', () => {
  it('takes a regex, never a file or a filter name', async () => {
    const testFilter = vi.fn(async () => ({
      filter: 'x',
      lines: 1,
      matched: 0,
      missed: 1,
      ignored: 0,
      regexes: [],
      matchedLines: [],
      missedLines: [],
      error: null,
    }));
    await start({ testFilter });
    const test = (failregex: string) => send('POST', '/hosts/1/jails/sshd/filter-test', { lines: 'x', failregex });
    for (const bad of ['/etc/shadow', '../../etc/shadow', 'sshd', 'sshd[mode=aggressive]', 'no address tag here']) {
      expect((await test(bad)).code, bad).toBe('VALIDATION');
    }
    expect((await test('Failed password for .* from <HOST>')).result).toMatchObject({ missed: 1 });
    expect(testFilter).toHaveBeenCalledTimes(1);
  });
});

describe('jail.d overrides', () => {
  it('writes its own drop-in, read last, and keeps the other jails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bvr-conf-'));
    try {
      writeJailOverrides(dir, 'sshd', { bantime: '3600', ignoreip: '127.0.0.0/8 203.0.113.0/24' });
      writeJailOverrides(dir, 'recidive', { maxretry: '2' });
      writeJailOverrides(dir, 'sshd', { bantime: '600' });
      const text = readFileSync(join(dir, 'jail.d', OVERRIDES_FILE), 'utf8');
      expect(text).toContain('# Written by BanviewR');
      expect(text).toContain('[sshd]\nbantime = 600\nignoreip = 127.0.0.0/8 203.0.113.0/24\n');
      expect(text).toContain('[recidive]\nmaxretry = 2\n');
      expect(readJailConfigs(dir).find((j) => j.name === 'sshd')).toMatchObject({ bantime: 600 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the ignore list fail2ban prints', () => {
    const text = 'These IP addresses/networks are ignored:\n|- 127.0.0.0/8\n|- 203.0.113.0/24\n`- ::1';
    expect(parseIgnoreList(text)).toEqual(['127.0.0.0/8', '203.0.113.0/24', '::1']);
    expect(parseIgnoreList('No IP address/network is ignored')).toEqual([]);
  });

  it("reads fail2ban-regex's report and its errors", () => {
    const report = [
      'Running tests',
      'Failregex: 2 total',
      '|-  #) [# of hits] regular expression',
      '|   4) [1] ^Failed \\S+ for .* from <HOST>',
      '|   6) [0] ^Invalid user .* from <HOST>',
      '`-',
      '',
      'Lines: 3 lines, 0 ignored, 1 matched, 2 missed',
      '[processed in 0.00 sec]',
      '',
      '|- Matched line(s):',
      '|  host sshd[1]: Failed password for root from 203.0.113.7',
      '`-',
      '|- Missed line(s):',
      '|  nonsense',
      '|  other',
      '`-',
    ].join('\n');
    expect(parseFilterTest('sshd', report)).toEqual({
      filter: 'sshd',
      lines: 3,
      ignored: 0,
      matched: 1,
      missed: 2,
      regexes: [
        { regex: '^Failed \\S+ for .* from <HOST>', hits: 1 },
        { regex: '^Invalid user .* from <HOST>', hits: 0 },
      ],
      matchedLines: ['host sshd[1]: Failed password for root from 203.0.113.7'],
      missedLines: ['nonsense', 'other'],
      error: null,
    });
    const broken =
      "Use   failregex line : bad(regex\nERROR: Unable to compile regular expression 'bad(regex':\nmissing ), unterminated subpattern at position 3";
    expect(parseFilterTest('bad(regex', broken).error).toBe(
      "Unable to compile regular expression 'bad(regex': missing ), unterminated subpattern at position 3",
    );
  });
});

describe('ignoreip overview', () => {
  it('lists each entry with the jails ignoring it, and whether the caller is covered', async () => {
    const own: Record<string, string[]> = {
      sshd: ['127.0.0.0/8', '::1'],
      nginx: ['127.0.0.0/8', '::1', '203.0.113.0/24'],
    };
    await start({
      listJails: async () => [
        { name: 'sshd', ...idle, bannedIps: [] },
        { name: 'nginx', ...idle, bannedIps: [] },
      ],
      jailSettings: async (jail) => ({ ...SETTINGS, ignoreip: own[jail] ?? [] }),
    });
    expect(await send('GET', '/hosts/1/ignoreip')).toMatchObject({
      overview: {
        jails: ['nginx', 'sshd'],
        entries: [
          { entry: '127.0.0.0/8', jails: ['nginx', 'sshd'] },
          { entry: '::1', jails: ['nginx', 'sshd'] },
          { entry: '203.0.113.0/24', jails: ['nginx'] },
        ],
        // app.inject comes from 127.0.0.1
        you: { ip: '127.0.0.1', coveredBy: ['127.0.0.0/8'] },
      },
    });
  });
});

describe('ban many', () => {
  it('reads the bantime once for a whole batch of a chosen length', async () => {
    const ban = vi.fn(async () => {});
    const jailSettings = vi.fn(async () => SETTINGS);
    await start({ ban, jailSettings });
    const targets = Array.from({ length: 30 }, (_, i) => `203.0.113.${i + 1}`);
    const result = await send('POST', '/hosts/1/jails/sshd/ban-many', { targets, duration: 600 });
    expect(result).toMatchObject({ banned: 30, failed: [] });
    expect(ban).toHaveBeenCalledTimes(30);
    expect(jailSettings).toHaveBeenCalledTimes(1);
    expect(app.db.select().from(timedUnbans).all()).toHaveLength(30);
  });

  it('bans each address on its own, lists the refused ones, one audit line per ban', async () => {
    const ban = vi.fn(async () => {});
    await start({ ban });
    const result = await send('POST', '/hosts/1/jails/sshd/ban-many', {
      targets: ['203.0.113.5', '203.0.113.5', 'not-an-ip', '127.0.0.1', '198.51.100.0/24'],
    });
    // app.inject comes from 127.0.0.1: banning it would lock the reader out
    expect(result).toEqual({
      ok: true,
      banned: 2,
      failed: [
        { target: 'not-an-ip', error: expect.any(String) },
        { target: '127.0.0.1', error: 'This would ban your own address' },
      ],
    });
    expect(ban).toHaveBeenCalledTimes(2);
    // Refused before anything runs, as a single ban of one's own address
    expect(audits('jail.ban').map(([target]) => target)).toEqual(['203.0.113.5', '198.51.100.0/24']);
  });
});

describe('log level', () => {
  it('reads it, changes it for an admin with an audit line, refuses an unknown level', async () => {
    let level: Loglevel = 'INFO';
    const setLoglevel = vi.fn(async (next: Loglevel) => {
      level = next;
      return { persisted: true };
    });
    await start({ loglevel: async () => level, setLoglevel });
    expect(await send('GET', '/hosts/1/loglevel')).toEqual({ ok: true, level: 'INFO', persistable: false });
    expect(await send('PUT', '/hosts/1/loglevel', { level: 'NOTICE' })).toEqual({
      ok: true,
      level: 'NOTICE',
      persisted: true,
    });
    expect((await send('PUT', '/hosts/1/loglevel', { level: 'LOUD' })).ok).toBe(false);
    expect(setLoglevel).toHaveBeenCalledOnce();
    expect(audits('fail2ban.loglevel')).toEqual([['NOTICE', null, true]]);
  });
});
