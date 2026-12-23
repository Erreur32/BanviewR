import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { jailCheckIssues } from '../../shared/jailChecks.ts';
import { fileList, journalArgs, runJailChecks, staleConfigs } from './jailChecks.ts';

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bvr-jailchecks-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sessionLines = Array.from(
  { length: 6 },
  (_, i) => `Dec 12 16:16:32 host sshd-session[${100 + i}]: Invalid user zz${i} from 203.0.113.${i} port 5815${i}`,
);
const report = (matched: number) => `Lines: 12 lines, 0 ignored, ${matched} matched, ${12 - matched} missed\n`;

describe('journalArgs', () => {
  it('passes fail2ban journal matches to journalctl as they are', () => {
    const status = '|  `- Journal matches:\t_SYSTEMD_UNIT=ssh.service + _COMM=sshd\n`- Actions';
    expect(journalArgs(status)).toEqual(['_SYSTEMD_UNIT=ssh.service', '+', '_COMM=sshd']);
  });

  it('refuses anything that is not FIELD=value or +', () => {
    expect(journalArgs('Journal matches: _COMM=sshd --since=yesterday')).toBeNull();
    expect(journalArgs('Journal matches: + _COMM=sshd')).toBeNull();
    expect(journalArgs('File list: /var/log/auth.log')).toBeNull();
  });
});

describe('fileList', () => {
  it('reads the files of a jail status', () => {
    expect(fileList('|  `- File list:\t/var/log/auth.log /var/log/a b\n')).toEqual(['/var/log/auth.log', '/var/log/a']);
  });
});

describe('staleConfigs', () => {
  it('finds files a package left next to the ones kept', async () => {
    const conf = tempDir();
    mkdirSync(join(conf, 'filter.d'));
    writeFileSync(join(conf, 'filter.d', 'sshd.conf'), '');
    writeFileSync(join(conf, 'filter.d', 'sshd.conf.dpkg-dist'), '');
    // Nothing kept next to it: nothing stale
    writeFileSync(join(conf, 'filter.d', 'gone.conf.rpmnew'), '');
    writeFileSync(join(conf, 'jail.conf'), '');
    writeFileSync(join(conf, 'jail.conf.ucf-dist'), '');
    expect(await staleConfigs(conf)).toEqual([
      { file: 'filter.d/sshd.conf', packaged: 'filter.d/sshd.conf.dpkg-dist', used: false },
      { file: 'jail.conf', packaged: 'jail.conf.ucf-dist', used: false },
    ]);
  });
});

describe('runJailChecks', () => {
  const deps = (conf: string, statuses: Record<string, string>, matched: Record<string, number>) => ({
    command: async (args: string[]) => statuses[args[1] ?? ''] ?? '',
    confPath: conf,
    filterOf: (jail: string) => (jail === 'nofilter' ? undefined : jail),
    regex: async (filter: string) =>
      filter === 'broken' ? 'ERROR: Unable to compile regex\n' : report(matched[filter] ?? 0),
    journal: async (args: string[]) => {
      if (args.includes('_COMM=none')) throw new Error('journalctl is not available here');
      return `${sessionLines.join('\n')}\n`;
    },
  });

  it('says which jails see their log, are blind, quiet or cannot be read', async () => {
    const conf = tempDir();
    const log = join(conf, 'auth.log');
    writeFileSync(log, `${sessionLines.join('\n')}\n`);
    const quiet = join(conf, 'quiet.log');
    writeFileSync(quiet, 'Dec 12 16:00:00 host app[1]: all good\n');
    const result = await runJailChecks(
      deps(
        conf,
        {
          sshd: `File list:\t${log}`,
          seen: `File list:\t${log}`,
          calm: `File list:\t${quiet}`,
          gone: `File list:\t${join(conf, 'missing.log')}`,
          journald: 'Journal matches:\t_SYSTEMD_UNIT=ssh.service + _COMM=sshd',
          nojournal: 'Journal matches:\t_COMM=none',
          broken: `File list:\t${log}`,
          nofilter: `File list:\t${log}`,
        },
        { seen: 6 },
      ),
      ['sshd', 'seen', 'calm', 'gone', 'journald', 'nojournal', 'broken', 'nofilter'],
    );
    const by = Object.fromEntries(result.jails.map((j) => [j.jail, j]));
    expect(by.sshd).toMatchObject({ state: 'blind', source: 'file', lines: 6, failures: 6, hint: 'sshdSession' });
    expect(by.seen).toMatchObject({ state: 'ok', matched: 6, hint: null });
    expect(by.calm).toMatchObject({ state: 'quiet', lines: 1, failures: 0 });
    expect(by.gone).toMatchObject({ state: 'noSource', detail: join(conf, 'missing.log') });
    expect(by.journald).toMatchObject({ state: 'blind', source: 'journal', hint: null });
    expect(by.nojournal).toMatchObject({ state: 'unknown', source: 'journal' });
    expect(by.broken).toMatchObject({ state: 'filterError', detail: 'Unable to compile regex' });
    expect(by.nofilter).toMatchObject({ state: 'quiet', source: 'none' });
    expect(jailCheckIssues(result)).toEqual(['blind:journald', 'blind:sshd', 'filterError:broken', 'noSource:gone']);
  });

  it('does not call a jail blind for refusals that are not failed sign-ins', async () => {
    const conf = tempDir();
    const log = join(conf, 'error.log');
    // Seen on real machines, each once reported as a blind jail
    const refusals = [
      '[security2:error] [client 203.0.113.7:1] ModSecurity: Access denied with code 403 (phase 2).',
      '[authz_core:error] [client 203.0.113.7:1] AH01630: client denied by server configuration: /srv/x',
      'host systemd[1]: mnt-home.mount: Failed with result exit-code.',
      'host sshd-session[9]: banner exchange: Connection from 203.0.113.7 port 33866: invalid format',
    ];
    writeFileSync(log, `${refusals.flatMap((line) => Array(6).fill(line)).join('\n')}\n`);
    const result = await runJailChecks(deps(conf, { sshd: `File list:\t${log}` }, {}), ['sshd']);
    expect(result.jails[0]).toMatchObject({ state: 'quiet', failures: 0, lines: 24 });
  });

  it('leaves out failed sign-ins made on the machine itself, with no address to ban', async () => {
    const conf = tempDir();
    const log = join(conf, 'auth.log');
    // auth.log is shared: sshd's filter is right not to match these
    for (const line of [
      'sudo: pam_unix(sudo:auth): authentication failure; logname=zz uid=1000 euid=0 tty=/dev/pts/0 ruser=zz rhost=  user=zz',
      '2026-12-23T10:00:00.123456+01:00 host su[77]: pam_unix(su:auth): authentication failure; logname=zz uid=1000 euid=0 tty=/dev/pts/1 ruser=zz rhost=  user=root',
      'sudo:       zz : 3 incorrect password attempts ; TTY=pts/0 ; PWD=/home/zz ; USER=root ; COMMAND=/usr/bin/ls',
    ]) {
      writeFileSync(log, `${Array(6).fill(line).join('\n')}\n`);
      const result = await runJailChecks(deps(conf, { sshd: `File list: ${log}` }, {}), ['sshd']);
      expect(result.jails[0], line).toMatchObject({ state: 'quiet', failures: 0 });
    }
  });

  it('counts a failed sign-in whatever way its origin is written', async () => {
    const conf = tempDir();
    const log = join(conf, 'auth.log');
    for (const origin of ['from 203.0.113.4 port 2', 'from 2001:db8::7 port 2', 'from host.example.com port 2']) {
      writeFileSync(log, `${Array(6).fill(`sshd[9]: Failed password for zz ${origin} ssh2`).join('\n')}\n`);
      const result = await runJailChecks(deps(conf, { sshd: `File list: ${log}` }, {}), ['sshd']);
      expect(result.jails[0], origin).toMatchObject({ state: 'blind', failures: 6 });
    }
  });

  it('still tells failed sign-ins of any program', async () => {
    const conf = tempDir();
    for (const [i, line] of [
      'sshd[1]: Failed password for root from 203.0.113.7 port 1 ssh2',
      'dovecot: imap-login: Disconnected (auth failed, 3 attempts): rip=203.0.113.7',
      'postfix/smtpd[1]: warning: unknown[203.0.113.7]: SASL LOGIN authentication failed: UGFzc3dvcmQ6',
      '[auth_basic:error] [client 203.0.113.7:1] AH01617: user bob: authentication failure for "/": Password Mismatch',
      '{"message":"Login failed: bob (Remote IP: 203.0.113.7)"}',
    ].entries()) {
      const log = join(conf, `${i}.log`);
      writeFileSync(log, `${Array(5).fill(line).join('\n')}\n`);
      const result = await runJailChecks(deps(conf, { app: `File list:\t${log}` }, {}), ['app']);
      expect(result.jails[0], line).toMatchObject({ state: 'blind', failures: 5 });
    }
  });

  it('leaves out failures another jail catches in the same log', async () => {
    const conf = tempDir();
    const log = join(conf, 'error.log');
    writeFileSync(log, `${Array(6).fill('app: login failed for bob from 203.0.113.7').join('\n')}\n`);
    const statuses = { overflows: `File list:\t${log}`, auth: `File list:\t${log}` };
    const states = async (matched: Record<string, number>) =>
      (await runJailChecks(deps(conf, statuses, matched), ['overflows', 'auth'])).jails.map((j) => j.state);
    expect(await states({ auth: 6 })).toEqual(['quiet', 'ok']);
    expect(await states({})).toEqual(['blind', 'blind']);
  });

  it('names a filter the package updated without replacing it', async () => {
    const conf = tempDir();
    mkdirSync(join(conf, 'filter.d'));
    writeFileSync(join(conf, 'filter.d', 'nginx.conf'), '[Definition]\nfailregex = ^old <HOST>$\n');
    writeFileSync(join(conf, 'filter.d', 'nginx.conf.dpkg-dist'), '[Definition]\nfailregex = ^new <HOST>$\n');
    // An action left behind is said, not warned about
    mkdirSync(join(conf, 'action.d'));
    writeFileSync(join(conf, 'action.d', 'pf.conf'), '');
    writeFileSync(join(conf, 'action.d', 'pf.conf.dpkg-dist'), '');
    const log = join(conf, 'error.log');
    writeFileSync(log, 'ok line\n');
    const result = await runJailChecks(deps(conf, { nginx: `File list:\t${log}` }, {}), ['nginx']);
    expect(result.jails[0]).toMatchObject({ state: 'quiet', hint: 'staleFilter' });
    expect(result.stale).toEqual([
      { file: 'action.d/pf.conf', packaged: 'action.d/pf.conf.dpkg-dist', used: false },
      {
        file: 'filter.d/nginx.conf',
        packaged: 'filter.d/nginx.conf.dpkg-dist',
        used: true,
        origin: { state: 'unknown', version: null, own: [] },
      },
    ]);
    expect(jailCheckIssues(result)).toEqual(['stale:filter.d/nginx.conf']);
  });
});
