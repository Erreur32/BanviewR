import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkConfigContent,
  listConfigFiles,
  MASKED,
  maskSecrets,
  planJailLocalSplit,
  readConfigFile,
} from './configFiles.ts';
import { localConnector } from './local.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bvr-config-'));
  mkdirSync(join(dir, 'jail.d'));
  mkdirSync(join(dir, 'filter.d'));
  writeFileSync(join(dir, 'jail.conf'), '[sshd]\nenabled = true\n\n[nginx]\nenabled = true\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function script(name: string, body: string) {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const refused = (dirName: 'jail.d' | 'filter.d', content: string) => {
  try {
    checkConfigContent(dirName, content);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
};

describe('config content check', () => {
  it('lets jail.d set what bans, never what runs', () => {
    expect(
      refused('jail.d', '[sshd]\n  logpath = /var/log/a\n      /var/log/b\n\n      # note\n      /var/log/c\n'),
    ).toBeNull();
    const ok =
      '# mine\n[sshd]\nenabled = true\nbantime = 1h\nlogpath = %(sshd_log)s\n  /var/log/other.log\nignoreip = 127.0.0.1/8 ::1\nfilter = sshd[mode=aggressive]\n';
    expect(refused('jail.d', ok)).toBeNull();
    for (const bad of [
      '[sshd]\naction = iptables[actionban="touch /tmp/x"]',
      '[sshd]\nbanaction = nftables',
      '[sshd]\nignorecommand = /bin/true',
      '[sshd]\nbantime.formula = __import__("os").system("x")',
      '[sshd]\nport = 22; touch /tmp/x',
      '[DEFAULT]\ndestemail = a@b',
      '[sshd]\nlogpath = /var/log/x; touch /tmp/x',
      '[sshd]\nlogpath = %(action_)s',
      // configparser: same indent as the key above is a new key, not the rest of its value
      '[sshd]\n  bantime = 1\n  action = iptables',
      '[sshd]\nlogpath = /var/log/a\n  /var/log/b\n  [x]\naction = y',
      '[sshd]\njust a line',
      '[INCLUDES]\nbefore = x.conf',
      'bantime = 1',
    ]) {
      expect(refused('jail.d', bad), bad).toMatch(/^Not saved: line \d/);
    }
  });

  it('lets filter.d hold regexes, and include files of filter.d only', () => {
    const ok =
      '[INCLUDES]\nbefore = common.conf\n[Definition]\nfailregex = ^Failed .* from <HOST>$\n            ^Invalid user .* <HOST>\nignoreregex =\n[Init]\njournalmatch = _COMM=sshd\n';
    expect(refused('filter.d', ok)).toBeNull();
    expect(refused('filter.d', '[INCLUDES]\nbefore = ../../shadow')).toMatch(/file names of filter.d/);
    expect(refused('filter.d', '[Foo]\nx = 1')).toMatch(/unknown section/);
  });
});

describe('secrets in config files', () => {
  it('hides API keys and passwords, never the keys the editor writes nor a filter', () => {
    const jail = [
      '[DEFAULT]',
      'abuseipdb_apikey = 0123secret',
      'destemail = admin@example.org',
      'action = %(action_)s',
      '         abuseipdb[abuseipdb_apikey="0123secret", abuseipdb_category="18"]',
      'smtp_password: hunter2',
      '[sshd]',
      'logpath = /var/log/passwords-app.log',
      'bantime = 1h',
    ].join('\n');
    const shown = maskSecrets('', jail);
    expect(shown).not.toContain('0123secret');
    expect(shown).not.toContain('hunter2');
    expect(shown).toContain(`abuseipdb_apikey = ${MASKED}`);
    expect(shown).toContain(`smtp_password: ${MASKED}`);
    expect(shown).toContain('destemail = admin@example.org');
    expect(shown).toContain('logpath = /var/log/passwords-app.log');
    expect(shown.split('\n')).toHaveLength(9);
    const filter = '[Definition]\nfailregex = ^Failed password for .* from <HOST>\n';
    expect(maskSecrets('filter.d', filter)).toBe(filter);
    // Saving it back would write the mask
    expect(refused('jail.d', `[sshd]\nbantime = ${MASKED}\n`)).toMatch(/hidden by BanviewR/);
  });

  it('hides addresses that carry a secret, whatever their key is called', () => {
    const jail = [
      '[DEFAULT]',
      'mta = sendmail',
      'action = %(action_)s',
      '         slack[url="https://hooks.slack.com/services/T000/B000/abcdef"]', // example value
      // A Discord-style address on another host: the path alone gives it away
      'notify_url = https://chat.example.org/api/webhooks/123/abc',
      'telegram = https://api.telegram.org/bot123456:ABC-def/sendMessage', // example value
      'relay = smtp://mailer:hunter2@mail.example.org:587',
      'extra_header = Authorization: Basic dXNlcjpwYXNz',
      'homepage = https://example.org/about',
      '[sshd]',
      'logpath = /var/log/auth.log',
    ].join('\n');
    const shown = maskSecrets('', jail);
    for (const secret of ['abcdef', '/api/webhooks/123', 'bot123456', 'hunter2', 'dXNlcjpwYXNz']) {
      expect(shown, secret).not.toContain(secret);
    }
    expect(shown).toContain('homepage = https://example.org/about');
    expect(shown).toContain('logpath = /var/log/auth.log');
    expect(shown).toContain('mta = sendmail');
  });

  it('reads a long line in one pass', () => {
    const long = `[sshd]\nlogpath = ${'a'.repeat(200_000)}${'.'.repeat(50_000)}!\n[INCLUDES]\nbefore = ${'a.'.repeat(100_000)}!`;
    const start = Date.now();
    refused('jail.d', long);
    refused('filter.d', long);
    maskSecrets('', long);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('config files', () => {
  it('lists regular files only and says which can be edited', async () => {
    writeFileSync(join(dir, 'jail.d', 'mine.local'), '[sshd]\n');
    writeFileSync(join(dir, 'jail.d', 'defaults-debian.conf'), '[sshd]\n');
    writeFileSync(join(dir, 'filter.d', 'sshd.conf'), '[Definition]\n');
    symlinkSync('/etc/passwd', join(dir, 'filter.d', 'evil.local'));
    const { files, writable } = await listConfigFiles(dir);
    expect(writable).toEqual(['jail.d', 'filter.d']);
    expect(files.map((f) => [f.dir, f.name, f.editable])).toEqual([
      ['', 'jail.conf', false],
      ['jail.d', 'defaults-debian.conf', false],
      ['jail.d', 'mine.local', true],
      ['filter.d', 'sshd.conf', false],
    ]);
    await expect(readConfigFile(dir, 'filter.d', 'evil.local')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(readConfigFile(dir, 'jail.d', '../jail.conf')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(readConfigFile(dir, '', 'paths-common.conf')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('config file writes', () => {
  // fail2ban's test fails on BROKEN; a reload with DROP in jail.d loses nginx
  const host = () =>
    localConnector(
      { socketPath: '/run/x.sock', dbPath: join(dir, 'none.sqlite3'), confPath: dir },
      script(
        'client',
        `echo "$*" >> ${dir}/calls
case "$*" in
  *" -t") if grep -rqs BROKEN ${dir}/jail.d ${dir}/filter.d; then echo "ERROR   Errors in jail 'sshd'. ERROR: test configuration failed"; else echo "OK: configuration test is successful"; fi;;
  *" status") if grep -rqs DROP ${dir}/jail.d; then printf 'Status\\n\`- Jail list:\\tsshd\\n'; else printf 'Status\\n\`- Jail list:\\tsshd, nginx\\n'; fi;;
esac`,
      ),
      script(
        'regex',
        `grep -qs 'bad(' ${dir}/filter.d/mine.local && echo "ERROR: Unable to compile regular expression 'bad('"; exit 0`,
      ),
    );
  const file = (d: string, n: string) => join(dir, d, n);
  const reloads = () =>
    readFileSync(join(dir, 'calls'), 'utf8')
      .split('\n')
      .filter((l) => l.endsWith(' reload')).length;

  it('writes, tests, reloads, and sets a removed file aside', async () => {
    await host().writeConfigFile('jail.d', 'mine.local', '[sshd]\nmaxretry = 3\n');
    expect(readFileSync(file('jail.d', 'mine.local'), 'utf8')).toBe('[sshd]\nmaxretry = 3\n');
    expect(reloads()).toBe(1);
    await host().writeConfigFile('jail.d', 'mine.local', null);
    expect(readdirSync(join(dir, 'jail.d'))).toEqual([expect.stringMatching(/^mine\.local\.removed-\d+$/)]);
  });

  it('puts the old file back when fail2ban refuses the new one', async () => {
    writeFileSync(file('jail.d', 'mine.local'), '[sshd]\nmaxretry = 3\n');
    await expect(host().writeConfigFile('jail.d', 'mine.local', '[sshd]\nfilter = BROKEN\n')).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expect.stringContaining('fail2ban refused the config'),
    });
    expect(readFileSync(file('jail.d', 'mine.local'), 'utf8')).toBe('[sshd]\nmaxretry = 3\n');
    // The new file never reached fail2ban
    expect(reloads()).toBe(0);
  });

  it('removes a new filter that does not compile, and a file that loses a jail', async () => {
    await expect(
      host().writeConfigFile('filter.d', 'mine.local', '[Definition]\nfailregex = bad(\n'),
    ).rejects.toMatchObject({
      message: expect.stringContaining('The filter does not load'),
    });
    expect(existsSync(file('filter.d', 'mine.local'))).toBe(false);

    await expect(host().writeConfigFile('jail.d', 'drop.local', '[nginx]\nfilter = DROP\n')).rejects.toMatchObject({
      message: 'fail2ban dropped nginx on reload',
    });
    expect(existsSync(file('jail.d', 'drop.local'))).toBe(false);
    // Reloaded once with the file, once more without it
    expect(reloads()).toBe(2);
  });

  it('never writes through a link', async () => {
    symlinkSync(join(dir, 'jail.conf'), file('jail.d', 'link.local'));
    await expect(host().writeConfigFile('jail.d', 'link.local', '[sshd]\n')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    symlinkSync(join(dir, 'jail.conf'), file('jail.d', 'mine.local.bvr-tmp'));
    await host().writeConfigFile('jail.d', 'mine.local', '[sshd]\nmaxretry = 3\n');
    expect(readFileSync(join(dir, 'jail.conf'), 'utf8')).toContain('[nginx]');
  });

  it('refuses .conf files and folders mounted read-only', async () => {
    await expect(host().writeConfigFile('jail.d', 'x.conf', '[sshd]\n')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    chmodSync(join(dir, 'filter.d'), 0o555);
    const writable = (await listConfigFiles(dir)).writable;
    chmodSync(join(dir, 'filter.d'), 0o755);
    // root ignores the mode bits: only a read-only mount says no there
    if (process.getuid?.() !== 0) expect(writable).toEqual(['jail.d']);
  });
});

describe('several files at once', () => {
  it('writes them with one test and one reload, and puts every one back when one fails', async () => {
    const host = localConnector(
      { socketPath: '/run/x.sock', dbPath: join(dir, 'none.sqlite3'), confPath: dir },
      script(
        'client',
        `echo "$*" >> ${dir}/calls
case "$*" in
  *" -t") if grep -rqs BROKEN ${dir}/jail.d; then echo "ERROR: test configuration failed"; else echo "OK: configuration test is successful"; fi;;
  *" status") printf 'Status\\n\`- Jail list:\\tsshd, nginx\\n';;
esac`,
      ),
    );
    const calls = () => readFileSync(join(dir, 'calls'), 'utf8').split('\n');
    await host.writeConfigFiles('jail.d', [
      { name: 'sshd.local', content: '[sshd]\nmaxretry = 3\n' },
      { name: 'nginx.local', content: '[nginx]\nmaxretry = 4\n' },
    ]);
    expect(readFileSync(join(dir, 'jail.d', 'nginx.local'), 'utf8')).toBe('[nginx]\nmaxretry = 4\n');
    expect(calls().filter((l) => l.endsWith(' -t'))).toHaveLength(1);
    expect(calls().filter((l) => l.endsWith(' reload'))).toHaveLength(1);

    await expect(
      host.writeConfigFiles('jail.d', [
        { name: 'sshd.local', content: '[sshd]\nmaxretry = 9\n' },
        { name: 'new.local', content: '[new]\nfilter = BROKEN\n' },
      ]),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(readFileSync(join(dir, 'jail.d', 'sshd.local'), 'utf8')).toBe('[sshd]\nmaxretry = 3\n');
    expect(existsSync(join(dir, 'jail.d', 'new.local'))).toBe(false);
    await expect(
      host.writeConfigFiles('jail.d', [
        { name: 'a.local', content: '[a]\n' },
        { name: 'a.local', content: '[a]\n' },
      ]),
    ).rejects.toMatchObject({ message: 'Same file twice' });
  });
});

describe('jail.local split into jail.d', () => {
  const jailLocal = [
    '[DEFAULT]',
    'bantime = 1h',
    'banaction = nftables',
    '',
    '[sshd]',
    'enabled = true',
    'port    = ssh,2222',
    'logpath = %(sshd_log)s',
    'action  = %(action_mwl)s',
    '          abuseipdb[abuseipdb_apikey="k"]',
    'ignoreip = 127.0.0.1/8',
    '           192.168.0.0/16',
    '',
    '[nginx-x]',
    'action = iptables[name=x]',
    '',
    '[web]',
    'enabled = true',
    'port = 80 -j ACCEPT',
    'maxretry = 3',
    '',
    '[bad/name]',
    'enabled = true',
  ].join('\n');

  it('copies the editable keys of each jail, verbatim, and leaves actions and [DEFAULT] behind', () => {
    const plan = planJailLocalSplit(jailLocal, new Set(['web.local']), '# note');
    const sshd = plan.find((e) => e.jail === 'sshd');
    expect(sshd).toMatchObject({
      file: 'sshd.local',
      keys: ['enabled', 'port', 'logpath', 'ignoreip'],
      kept: ['action'],
    });
    expect(sshd?.skipped).toBeNull();
    expect(sshd?.content).toBe(
      '# note\n[sshd]\nenabled = true\nport    = ssh,2222\nlogpath = %(sshd_log)s\nignoreip = 127.0.0.1/8\n           192.168.0.0/16\n',
    );
    expect(() => checkConfigContent('jail.d', sshd?.content ?? '')).not.toThrow();
    expect(plan.find((e) => e.jail === 'nginx-x')).toMatchObject({ skipped: 'NO_KEYS', kept: ['action'] });
    // Already in jail.d: never overwritten; a port with a second argument stays behind
    expect(plan.find((e) => e.jail === 'web')).toMatchObject({
      skipped: 'EXISTS',
      keys: ['enabled', 'maxretry'],
      kept: ['port'],
    });
    expect(plan.find((e) => e.jail === 'bad/name')).toMatchObject({ skipped: 'NAME' });
    expect(plan.map((e) => e.jail)).not.toContain('DEFAULT');
  });
});

describe('port in jail.d', () => {
  it('takes names, numbers and ranges, not a second argument', () => {
    expect(() => checkConfigContent('jail.d', '[web]\nport = http,https,8000:8100\n')).not.toThrow();
    expect(() => checkConfigContent('jail.d', '[web]\nport = 22 -j ACCEPT\n')).toThrow(/a port is a name/);
  });
});
