import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectLocalFail2ban } from './detect.ts';
import {
  jailExtraChanges,
  parseDuration,
  parseJailExtras,
  readJailConfigs,
  setIniKeys,
  writeJailOverrides,
} from './jailConfig.ts';
import { localConnector, parseJailList, parseJailStatus } from './local.ts';
import { nodeSqlite, type OpenReadOnly, setSqliteDriver } from './sqliteDriver.ts';
import { ACTIVE_BANS_MAX, activeBans, bansSince, recentBans } from './sqliteReader.ts';

let dir: string;
let server: Server | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'banviewr-'));
});
afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

function script(name: string, body: string) {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function fakeProc(cmdlines: Record<string, string[]>) {
  const procDir = join(dir, 'proc');
  mkdirSync(procDir);
  for (const [pid, argv] of Object.entries(cmdlines)) {
    mkdirSync(join(procDir, pid));
    writeFileSync(join(procDir, pid, 'cmdline'), argv.join('\0'));
  }
  return procDir;
}

describe('localConnector', () => {
  it('passes the instance socket and reports the server version', async () => {
    const client = script('client', 'echo "$1 $2 $3" > "$(dirname "$0")/args"; echo 1.1.0');
    const status = await localConnector(
      { socketPath: '/run/custom.sock', dbPath: '/none', confPath: '/none' },
      client,
    ).status();
    expect(status).toEqual({ reachable: true, version: '1.1.0', error: null });
    expect(readFileSync(join(dir, 'args'), 'utf8').trim()).toBe('-s /run/custom.sock version');
  });

  it('reports an unreachable server', async () => {
    const client = script('client', 'echo "Failed to access socket path" >&2; exit 255');
    const socketPath = join(dir, 'f2b.sock');
    writeFileSync(socketPath, '');
    const status = await localConnector({ socketPath, dbPath: '/none', confPath: '/none' }, client).status();
    expect(status).toEqual({ reachable: false, version: null, error: 'UNREACHABLE' });
  });

  it('reports a missing client, and a missing socket first', async () => {
    const socketPath = join(dir, 'f2b.sock');
    const at = (path: string) =>
      localConnector({ socketPath: path, dbPath: '/none', confPath: '/none' }, join(dir, 'nope')).status();
    expect(await at('/run/custom.sock')).toEqual({ reachable: false, version: null, error: 'NO_SOCKET' });
    writeFileSync(socketPath, '');
    expect(await at(socketPath)).toEqual({ reachable: false, version: null, error: 'CLIENT_MISSING' });
  });
});

describe('detectLocalFail2ban', () => {
  const noService = () => script('systemctl', 'echo not-found');

  it('finds a listening socket', async () => {
    const socket = join(dir, 'f2b.sock');
    server = createServer();
    await new Promise<void>((resolve) => server?.listen(socket, resolve));
    expect(await detectLocalFail2ban(socket, { procDir: fakeProc({}), systemctl: noService() })).toEqual({
      mode: 'external',
      reason: 'socket',
    });
  });

  it('ignores a file that does not listen', async () => {
    const stale = join(dir, 'stale.sock');
    writeFileSync(stale, '');
    expect(await detectLocalFail2ban(stale, { procDir: fakeProc({}), systemctl: noService() })).toEqual({
      mode: 'none',
      reason: 'none',
    });
  });

  it('finds the server process, directly or through python', async () => {
    const direct = fakeProc({ 12: ['/usr/bin/fail2ban-server', '-xf', 'start'] });
    expect(await detectLocalFail2ban(join(dir, 'x'), { procDir: direct, systemctl: noService() })).toMatchObject({
      reason: 'process',
    });
    rmSync(direct, { recursive: true });
    const python = fakeProc({ 12: ['/usr/bin/python3', '/usr/bin/fail2ban-server', '-xf', 'start'] });
    expect(await detectLocalFail2ban(join(dir, 'x'), { procDir: python, systemctl: noService() })).toMatchObject({
      reason: 'process',
    });
  });

  it('is not fooled by a command that only mentions the server', async () => {
    const procDir = fakeProc({ 12: ['grep', '-r', 'fail2ban-server'], self: ['fail2ban-server'] });
    expect(await detectLocalFail2ban(join(dir, 'x'), { procDir, systemctl: noService() })).toMatchObject({
      reason: 'none',
    });
  });

  it('does not count the embedded server it was told about', async () => {
    const procDir = fakeProc({ 12: ['/usr/bin/fail2ban-server', '-f', '-x'] });
    const opts = { procDir, systemctl: noService() };
    expect(await detectLocalFail2ban(join(dir, 'x'), { ...opts, ignorePids: [12] })).toMatchObject({ reason: 'none' });
    expect(await detectLocalFail2ban(join(dir, 'x'), { ...opts, ignorePids: [13] })).toMatchObject({
      reason: 'process',
    });
  });

  it('counts a stopped but installed service', async () => {
    const systemctl = script('systemctl', 'echo loaded');
    expect(await detectLocalFail2ban(join(dir, 'x'), { procDir: fakeProc({}), systemctl })).toEqual({
      mode: 'external',
      reason: 'service',
    });
  });

  it('counts a host socket folder replaced since the container started', async () => {
    const procDir = fakeProc({});
    mkdirSync(join(procDir, 'self'));
    const mount = (root: string) =>
      `404 389 0:25 ${root} /run/fail2ban ro,nosuid,nodev,noexec,relatime - tmpfs tmpfs rw,mode=755\n`;
    const opts = { procDir, systemctl: noService() };
    writeFileSync(join(procDir, 'self', 'mountinfo'), mount('/fail2ban'));
    expect(await detectLocalFail2ban('/run/fail2ban/fail2ban.sock', opts)).toMatchObject({ reason: 'none' });
    writeFileSync(join(procDir, 'self', 'mountinfo'), mount('/fail2ban//deleted'));
    expect(await detectLocalFail2ban('/run/fail2ban/fail2ban.sock', opts)).toEqual({
      mode: 'external',
      reason: 'mount',
    });
    // Another folder going away says nothing about fail2ban
    expect(await detectLocalFail2ban(join(dir, 'x', 'f2b.sock'), opts)).toMatchObject({ reason: 'none' });
  });

  it('survives a machine without systemd', async () => {
    const opts = { procDir: fakeProc({}), systemctl: join(dir, 'nope') };
    expect(await detectLocalFail2ban(join(dir, 'x'), opts)).toMatchObject({ reason: 'none' });
  });
});

describe('fail2ban-client output', () => {
  const output = [
    'Status for the jail: sshd',
    '|- Filter',
    '|  |- Currently failed:\t2',
    '|  |- Total failed:\t11',
    '|  `- File list:\t',
    '`- Actions',
    '   |- Currently banned:\t2',
    '   |- Total banned:\t5',
    '   `- Banned IP list:\t203.0.113.7 2001:db8::1',
  ].join('\n');

  it('reads a jail status', () => {
    expect(parseJailStatus('sshd', output)).toEqual({
      name: 'sshd',
      currentlyFailed: 2,
      totalFailed: 11,
      currentlyBanned: 2,
      totalBanned: 5,
      bannedIps: ['203.0.113.7', '2001:db8::1'],
      fileList: '',
    });
  });

  it('has no banned IP when the list is empty or missing', () => {
    expect(parseJailStatus('a', `   \`- Banned IP list:\t`).bannedIps).toEqual([]);
    expect(parseJailStatus('a', '').bannedIps).toEqual([]);
  });

  it('reads the jail list', () => {
    expect(parseJailList('Status\n|- Number of jail:\t2\n`- Jail list:\tsshd, nginx')).toEqual(['sshd', 'nginx']);
    expect(parseJailList('Status\n|- Number of jail:\t0\n`- Jail list:\t')).toEqual([]);
  });
});

describe('localConnector commands', () => {
  const connector = (body: string) =>
    localConnector(
      { socketPath: '/run/x.sock', dbPath: join(dir, 'none.sqlite3'), confPath: dir },
      script('client', body),
    );

  it('maps an unknown jail to NOT_FOUND', async () => {
    const jailError = `echo "Sorry but the jail 'x' does not exist"; echo "ERROR NOK: ('x',)" >&2; exit 255`;
    await expect(connector(jailError).jail('x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('starts a stopped jail with a full reload', async () => {
    const log = join(dir, 'calls');
    const host = connector(`echo "$*" >> ${log}; echo "Status for the jail: x"`);
    await host.jailAction('x', 'start');
    await host.jailAction('x', 'reload');
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    // The jail files are read from the instance's folder
    expect(calls).toEqual([
      `-s /run/x.sock -c ${dir} reload`,
      '-s /run/x.sock status x',
      `-s /run/x.sock -c ${dir} reload x`,
    ]);
  });

  it('changes settings at once, then writes them to its drop-in when the folder is writable', async () => {
    const log = join(dir, 'settings-calls');
    const host = connector(
      `echo "$*" >> ${log}; case "$5" in ignoreip) printf 'These IP addresses/networks are ignored:\\n|- 127.0.0.0/8\\n\`- 203.0.113.0/24\\n';; *) echo 600;; esac`,
    );
    expect(await host.configWritable()).toBe(true);
    const done = await host.setJailSettings('sshd', {
      bantime: 3600,
      ignoreipAdd: ['203.0.113.0/24'],
      ignoreipRemove: ['198.51.100.9'],
    });
    expect(done).toEqual({ persisted: true });
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    // An address fail2ban does not hold is not asked to go: it would answer an error
    expect(calls.filter((c) => c.includes(' set '))).toEqual([
      '-s /run/x.sock set sshd bantime 3600',
      '-s /run/x.sock set sshd addignoreip 203.0.113.0/24',
    ]);
    expect(readFileSync(join(dir, 'jail.d', 'zz-banviewr.local'), 'utf8')).toContain(
      // No ignoreip in the config: everything fail2ban holds was added
      '[sshd]\nbantime = 3600\nignoreip = %(known/ignoreip)s 127.0.0.0/8 203.0.113.0/24\n',
    );
    await host.unbanMany('sshd', ['203.0.113.7', '198.51.100.9']);
    expect(readFileSync(log, 'utf8').trim().split('\n').at(-1)).toBe(
      '-s /run/x.sock set sshd unbanip 203.0.113.7 198.51.100.9',
    );
  });

  describe('allowlist written so the jail keeps following jail.local', () => {
    // A fail2ban whose ignore list lives in a file: addignoreip and delignoreip change it
    const ignoring = (initial: string[]) => {
      const list = join(dir, 'ignored');
      const log = join(dir, 'ignore-calls');
      writeFileSync(list, initial.map((ip) => `${ip}\n`).join(''));
      writeFileSync(log, '');
      const host = connector(
        [
          `echo "$*" >> ${log}`,
          `case "$5" in`,
          `  addignoreip) echo "$6" >> ${list};;`,
          `  delignoreip) grep -vxF "$6" ${list} > ${list}.new; mv ${list}.new ${list};;`,
          `  ignoreip) echo 'These IP addresses/networks are ignored:'; sed 's/^/|- /' ${list};;`,
          `  *) echo 600;;`,
          `esac`,
        ].join('\n'),
      );
      return { host, calls: () => readFileSync(log, 'utf8') };
    };
    const conf = (name: string, text: string) => {
      mkdirSync(join(dir, 'jail.d'), { recursive: true });
      writeFileSync(join(dir, name), text);
    };
    const overrides = () => readFileSync(join(dir, 'jail.d', 'zz-banviewr.local'), 'utf8');
    const fallback = () => join(dir, 'jail.d', '00-banviewr.conf');

    it('writes only what BanviewR added, after the list jail.local gives', async () => {
      conf('jail.local', '[DEFAULT]\nignoreip = 127.0.0.1/8 ::1\n');
      const { host } = ignoring(['127.0.0.0/8', '::1']);
      expect(await host.setJailSettings('sshd', { ignoreipAdd: ['203.0.113.0/24'] })).toEqual({ persisted: true });
      expect(overrides()).toContain('[sshd]\nignoreip = %(known/ignoreip)s 203.0.113.0/24\n');
      // known/ needs some ignoreip before it, or fail2ban refuses the whole config
      expect(readFileSync(fallback(), 'utf8')).toContain('[DEFAULT]\nignoreip =\n');
    });

    it('leaves out the fallback when jail.conf sets an ignoreip itself: the fallback would replace it', async () => {
      conf('jail.conf', '[DEFAULT]\nignoreip = 127.0.0.1/8\n');
      const { host } = ignoring(['127.0.0.0/8']);
      await host.setJailSettings('sshd', { ignoreipAdd: ['203.0.113.0/24'] });
      expect(overrides()).toContain('ignoreip = %(known/ignoreip)s 203.0.113.0/24\n');
      expect(existsSync(fallback())).toBe(false);
    });

    it('takes the line out when the last address BanviewR added goes', async () => {
      conf('jail.local', '[DEFAULT]\nignoreip = 127.0.0.1/8\n');
      conf('jail.d/zz-banviewr.local', '[sshd]\nbantime = 600\nignoreip = %(known/ignoreip)s 203.0.113.0/24\n');
      const { host, calls } = ignoring(['127.0.0.0/8', '203.0.113.0/24']);
      await host.setJailSettings('sshd', { ignoreipRemove: ['203.0.113.0/24'] });
      expect(calls()).toContain('set sshd delignoreip 203.0.113.0/24');
      expect(overrides()).toContain('[sshd]\nbantime = 600\n');
      expect(overrides()).not.toContain('ignoreip');
    });

    it('refuses to take out an address jail.local gives, before asking fail2ban anything', async () => {
      conf('jail.local', '[DEFAULT]\nignoreip = 127.0.0.1/8 198.51.100.7\n');
      const { host, calls } = ignoring(['127.0.0.0/8', '198.51.100.7']);
      await expect(host.setJailSettings('sshd', { ignoreipRemove: ['198.51.100.7'] })).rejects.toMatchObject({
        code: 'FROM_CONFIG',
      });
      expect(calls()).not.toContain('delignoreip');
    });

    it('turns a jail frozen by an older version back into one that follows jail.local', async () => {
      conf('jail.local', '[DEFAULT]\nignoreip = 127.0.0.1/8\n');
      // The whole list, as BanviewR wrote it before
      conf('jail.d/zz-banviewr.local', '[sshd]\nignoreip = 127.0.0.0/8 198.51.100.0/24\n');
      const { host } = ignoring(['127.0.0.0/8', '198.51.100.0/24']);
      await host.setJailSettings('sshd', { ignoreipAdd: ['203.0.113.0/24'] });
      expect(overrides()).toContain('ignoreip = %(known/ignoreip)s 198.51.100.0/24 203.0.113.0/24\n');
      // Added by BanviewR back then: it may go
      await host.setJailSettings('sshd', { ignoreipRemove: ['198.51.100.0/24'] });
      expect(overrides()).toContain('ignoreip = %(known/ignoreip)s 203.0.113.0/24\n');
    });

    it("follows the jail's own ignoreip from another file rather than [DEFAULT]", async () => {
      conf('jail.local', '[DEFAULT]\nignoreip = 127.0.0.1/8\n\n[sshd]\nignoreip = 127.0.0.1/8 192.0.2.1\n');
      const { host } = ignoring(['127.0.0.0/8', '192.0.2.1']);
      await host.setJailSettings('sshd', { ignoreipAdd: ['203.0.113.0/24'] });
      expect(overrides()).toContain('ignoreip = %(known/ignoreip)s 203.0.113.0/24\n');
      await expect(host.setJailSettings('sshd', { ignoreipRemove: ['192.0.2.1'] })).rejects.toMatchObject({
        code: 'FROM_CONFIG',
      });
    });
  });

  it('reports a jail that a reload does not bring back', async () => {
    const body = `[ "$5" = reload ] && exit 0; echo "Sorry but the jail 'x' does not exist"; exit 255`;
    await expect(connector(body).jailAction('x', 'start')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reports a config the client could not read, even when it exits 0', async () => {
    const body = `echo "ERROR   Failed during configuration: Have not found any log file for nginx jail" >&2; exit 0`;
    await expect(connector(body).jailAction('x', 'start')).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expect.stringContaining('mount their folders read-only'),
    });
  });

  it('gives fail2ban-regex every pasted line, the last one too', async () => {
    const regex = script('regex', 'echo "Lines: $(wc -l < "$6") lines, 0 ignored, 0 matched, 1 missed"');
    const host = localConnector(
      { socketPath: '/run/x.sock', dbPath: '/none', confPath: dir },
      script('client', ''),
      regex,
    );
    expect(await host.testFilter('sshd', 'one line, no newline', 'x from <HOST>')).toMatchObject({ lines: 1 });
    expect(await host.testFilter('sshd', 'a\nb\n', 'x from <HOST>')).toMatchObject({ lines: 2 });
  });

  it('keeps slow filter tests apart from the slots fail2ban-client needs', async () => {
    const regex = script('slow-regex', 'sleep 2; echo "Lines: 1 lines, 0 ignored, 0 matched, 1 missed"');
    const host = localConnector(
      { socketPath: '/run/x.sock', dbPath: '/none', confPath: dir },
      script('quick-client', 'echo "Status for the jail: $3"'),
      regex,
    );
    const tests = Array.from({ length: 6 }, () => host.testFilter('sshd', 'a line', 'x from <HOST>'));
    const start = Date.now();
    await host.ban('sshd', '203.0.113.7');
    // Six tests at 2 s each would hold every slot for 4 s or more with a shared pool
    expect(Date.now() - start).toBeLessThan(1500);
    await Promise.all(tests);
  }, 15_000);

  it('hides client errors behind UNAVAILABLE', async () => {
    const failing = 'echo "/secret/path: denied" >&2; exit 255';
    await expect(connector(failing).ban('x', '203.0.113.7')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'fail2ban did not answer',
    });
  });

  it('runs at most five clients at once', async () => {
    const log = join(dir, 'log');
    const body = `echo start >> ${log}; sleep 0.2; echo end >> ${log}; echo 1.1.0`;
    const host = connector(body);
    await Promise.all(Array.from({ length: 8 }, () => host.status()));
    let running = 0;
    let peak = 0;
    for (const line of readFileSync(log, 'utf8').trim().split('\n')) {
      running += line === 'start' ? 1 : -1;
      peak = Math.max(peak, running);
    }
    expect(peak).toBe(5);
  });
});

// The central reads with better-sqlite3, the agent with Node's own SQLite: same answers from both
const betterSqlite: OpenReadOnly = (path) => new Database(path, { readonly: true, fileMustExist: true });

describe.each([
  ['better-sqlite3', betterSqlite],
  ['node:sqlite', nodeSqlite],
])('fail2ban database read with %s', (_name, driver) => {
  const NOW = Math.floor(Date.now() / 1000);
  beforeEach(() => setSqliteDriver(driver));

  function fail2banDb() {
    const path = join(dir, 'f2b.sqlite3');
    const db = new Database(path);
    db.exec('CREATE TABLE bans (jail TEXT, ip TEXT, timeofban INTEGER, bantime INTEGER, bancount INTEGER, data JSON)');
    const insert = db.prepare('INSERT INTO bans VALUES (?, ?, ?, ?, ?, ?)');
    insert.run('sshd', '203.0.113.1', NOW - 60, 600, 1, '{"failures": 7}');
    insert.run('sshd', '203.0.113.1', NOW - 86400 * 3, 600, 2, null);
    insert.run('nginx', '203.0.113.2', NOW - 86400 * 40, -1, 1, '{"failures": 3}');
    db.close();
    return path;
  }

  it('lists active bans, permanent ones included', () => {
    const bans = activeBans(fail2banDb());
    expect(bans.map((b) => [b.jail, b.failures])).toEqual([
      ['sshd', 7],
      ['nginx', 3],
    ]);
    expect(bans[0]?.bannedAt).toBe(new Date((NOW - 60) * 1000).toISOString());
  });

  it('lists recent bans with a limit', () => {
    expect(recentBans(fail2banDb(), 2)).toHaveLength(2);
  });

  it('reads bans oldest first, page by page', () => {
    const path = fail2banDb();
    expect(bansSince(path, 0, 2, 0).map((b) => b.jail)).toEqual(['nginx', 'sshd']);
    expect(bansSince(path, 0, 2, 2).map((b) => b.timeofban)).toEqual([NOW - 60]);
    expect(bansSince(path, NOW - 3600, 10, 0)).toHaveLength(1);
  });

  it('skips a ban without an address, it would block the sync', () => {
    const path = fail2banDb();
    const db = new Database(path);
    db.prepare('INSERT INTO bans VALUES (?, NULL, ?, 600, 1, NULL)').run('sshd', NOW);
    db.close();
    expect(bansSince(path, NOW - 3600, 10, 0)).toHaveLength(1);
  });

  // fail2ban 0.11 and later: the bans still running, one row per address and jail. Its hourly purge
  // empties `bans` by age whatever the ban's length, and only drops ended bans from `bips`
  function withCurrentBans(path: string, rows: [jail: string, ip: string, timeofban: number, bantime: number][]) {
    const db = new Database(path);
    db.exec(`CREATE TABLE bips (ip TEXT NOT NULL, jail TEXT NOT NULL, timeofban INTEGER NOT NULL,
      bantime INTEGER NOT NULL, bancount INTEGER NOT NULL default 1, data JSON, PRIMARY KEY(ip, jail))`);
    const insert = db.prepare('INSERT INTO bips (jail, ip, timeofban, bantime) VALUES (?, ?, ?, ?)');
    // One transaction: thousands of rows written one by one take seconds
    db.transaction(() => {
      for (const row of rows) insert.run(...row);
    })();
    db.close();
    return path;
  }

  it('lists a long ban that fail2ban purged from its history', () => {
    const yearLong = 86400 * 365;
    const path = withCurrentBans(fail2banDb(), [['recidive', '198.51.100.9', NOW - 86400 * 45, yearLong]]);
    expect(activeBans(path).map((b) => [b.jail, b.ip])).toEqual([['recidive', '198.51.100.9']]);
  });

  it('keeps the jails asked for before the cap, so a busy jail hides no other', () => {
    const crowd = Array.from({ length: ACTIVE_BANS_MAX }, (_, i): [string, string, number, number] => [
      'nginx',
      `10.0.${i >> 8}.${i & 255}`,
      NOW - 10,
      3600,
    ]);
    const path = withCurrentBans(fail2banDb(), [['sshd', '203.0.113.9', NOW - 600, 3600], ...crowd]);
    expect(activeBans(path)).toHaveLength(ACTIVE_BANS_MAX);
    expect(activeBans(path, ['sshd']).map((b) => b.ip)).toEqual(['203.0.113.9']);
  });

  it('leaves out a ban that ended and fail2ban has not purged yet', () => {
    const path = withCurrentBans(fail2banDb(), [
      ['sshd', '198.51.100.7', NOW - 7200, 3600],
      ['sshd', '198.51.100.8', NOW - 7200, -1],
    ]);
    expect(activeBans(path).map((b) => b.ip)).toEqual(['198.51.100.8']);
  });

  it('reports an unreadable database instead of an empty list', () => {
    expect(() => activeBans(join(dir, 'none.sqlite3'))).toThrowError(expect.objectContaining({ code: 'UNAVAILABLE' }));
  });
});

describe('jail config', () => {
  function conf(files: Record<string, string>) {
    mkdirSync(join(dir, 'jail.d'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return readJailConfigs(dir);
  }

  it('keeps the dotted settings of a jail when another jail changes', () => {
    writeJailOverrides(dir, 'sshd', { bantime: '3600', 'bantime.increment': 'true', 'bantime.maxtime': '604800' });
    writeJailOverrides(dir, 'nginx', { maxretry: '5' });
    const written = readFileSync(join(dir, 'jail.d', 'zz-banviewr.local'), 'utf8');
    expect(written).toContain('bantime.increment = true');
    expect(written).toContain('bantime.maxtime = 604800');
  });

  it('inherits defaults, in fail2ban override order', () => {
    const jails = conf({
      'jail.conf':
        '[DEFAULT]\nbantime = 10m\nmaxretry = 5\nenabled = false\n\n[sshd]\nport = ssh\n[nginx]\nfilter = web\n',
      'jail.d/a.conf': '[sshd]\nenabled = true\nbantime = 1h\n',
      'jail.local': '[sshd]\nmaxretry = 3\n',
      'jail.d/z.local': '[sshd]\nbantime = 1d\n',
    });
    expect(jails).toEqual([
      {
        name: 'sshd',
        enabled: true,
        filter: null,
        bantime: 86400,
        findtime: null,
        maxretry: 3,
        logpath: null,
        port: 'ssh',
      },
      {
        name: 'nginx',
        enabled: false,
        filter: 'web',
        bantime: 600,
        findtime: null,
        maxretry: 5,
        logpath: null,
        port: null,
      },
    ]);
  });

  it('leaves out reserved sections and treats a missing enabled as off', () => {
    const jails = conf({
      'jail.conf': '[INCLUDES]\nbefore = paths.conf\n[DEFAULT]\nmaxretry = 2\n[sshd]\nport = 22\n',
    });
    expect(jails).toMatchObject([{ name: 'sshd', enabled: false, maxretry: 2 }]);
  });

  it('keeps the case of jail names, handles comments and continuation lines', () => {
    const text = '# top\n[MyJail]\nenabled = true ; on\nfilter = %(__name__)s\nignoreip = 1.1.1.1\n  2.2.2.2\n';
    expect(conf({ 'jail.conf': text })).toMatchObject([{ name: 'MyJail', enabled: true, filter: 'MyJail' }]);
  });

  it('resolves %(key)s from the jail, then [DEFAULT]', () => {
    const text =
      '[DEFAULT]\nmode = normal\nfilter = %(__name__)s[mode=%(mode)s]\n[sshd]\n[postfix]\nmode = more\n[odd]\nfilter = x[a=%(nope)s]\n';
    expect(conf({ 'jail.conf': text }).map((j) => j.filter)).toEqual([
      'sshd[mode=normal]',
      'postfix[mode=more]',
      'x[a=%(nope)s]',
    ]);
  });

  it('survives a missing directory', () => {
    expect(readJailConfigs(join(dir, 'nope'))).toEqual([]);
  });

  it('reads durations', () => {
    expect(['600', '10m', '1.5h', '-1', '1h30m', undefined].map(parseDuration)).toEqual([
      600,
      600,
      5400,
      -1,
      null,
      null,
    ]);
  });
});

describe('jail extras', () => {
  it("reads fail2ban's answers, leaves out what it does not know", () => {
    expect(parseJailExtras({ increment: 'True', factor: '2', maxtime: '604800', usedns: 'warn' })).toEqual({
      increment: true,
      factor: 2,
      maxtime: 604800,
      usedns: 'warn',
    });
    expect(parseJailExtras({ increment: 'False', factor: '1.5', maxtime: 'None', usedns: undefined })).toEqual({
      increment: false,
      factor: 1.5,
      maxtime: null,
    });
    expect(parseJailExtras({ increment: undefined, factor: '', maxtime: 'x', usedns: 'maybe' })).toEqual({});
  });

  it("writes a change with fail2ban's names", () => {
    expect(jailExtraChanges({ increment: true, factor: 2, maxtime: 86400, usedns: 'no', bantime: 600 })).toEqual([
      ['bantime.increment', 'true'],
      ['bantime.factor', '2'],
      ['bantime.maxtime', '86400'],
      ['usedns', 'no'],
    ]);
  });
});

describe('setIniKeys', () => {
  const text =
    '# header\n\n[sshd]\nbantime = 600\nlogpath = /var/log/a.log\n          /var/log/b.log\n\n[web]\nmaxretry = 3\n';

  it('replaces the keys of one section, continued lines included, and leaves the rest', () => {
    expect(setIniKeys(text, 'sshd', { logpath: '/var/log/auth.log', port: 'ssh' })).toBe(
      '# header\n\n[sshd]\nbantime = 600\nlogpath = /var/log/auth.log\nport = ssh\n\n[web]\nmaxretry = 3\n',
    );
  });

  it('adds a section, or starts the file with its header', () => {
    expect(setIniKeys(text, 'app', { filter: 'app' })).toBe(`${text.trimEnd()}\n\n[app]\nfilter = app\n`);
    const fresh = setIniKeys('', 'app', { filter: 'app' });
    expect(fresh.startsWith('# Written by BanviewR')).toBe(true);
    expect(fresh.endsWith('[app]\nfilter = app\n')).toBe(true);
  });
});
