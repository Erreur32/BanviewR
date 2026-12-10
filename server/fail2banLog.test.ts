import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LogLine } from '../shared/logs.ts';
import { countAttempts, offsetOf, parseLine, readLog, searchLog } from './fail2banLog.ts';

const LINES = [
  '2026-12-05 00:10:29,271 fail2ban.filter         [1391]: INFO    [npm-4xx] Found 43.159.145.149 - 2026-12-05 00:10:29',
  '2026-12-05 00:11:13,143 fail2ban.observer       [1391]: INFO    [npm-4xx] Found 43.159.145.149, bad - 2026-12-05 00:11:13',
  '2026-12-05 00:11:13,338 fail2ban.actions        [1391]: WARNING [npm-4xx] 45.138.12.43 already banned',
  '2026-12-05 00:39:52,401 fail2ban.actions        [1391]: NOTICE  [custom-logwatch-notfound] Unban 34.76.15.11',
  '2026-12-05 00:46:29,770 fail2ban.actions        [1391]: NOTICE  [npm-auth] Ban 35.233.84.7',
  '2026-12-05 00:08:01,979 fail2ban.filterpyinotify[1391]: WARNING Unable to retrieve Watch object',
];

describe('fail2ban.log lines', () => {
  it('reads the time, level, jail, address and event', () => {
    expect(parseLine(LINES[0] as string)).toEqual({
      naive: Date.UTC(2026, 11, 5, 0, 10, 29, 271),
      logger: 'fail2ban.filter',
      level: 'INFO',
      message: '[npm-4xx] Found 43.159.145.149 - 2026-12-05 00:10:29',
      jail: 'npm-4xx',
      ip: '43.159.145.149',
      event: 'found',
    });
    expect(parseLine(LINES[1] as string)).toMatchObject({ logger: 'fail2ban.observer', ip: '43.159.145.149' });
    expect(parseLine(LINES[2] as string)).toMatchObject({ level: 'WARNING', ip: '45.138.12.43', event: 'already' });
    expect(parseLine(LINES[3] as string)).toMatchObject({ event: 'unban', ip: '34.76.15.11' });
    expect(parseLine(LINES[4] as string)).toMatchObject({ event: 'ban', jail: 'npm-auth' });
    expect(
      parseLine(
        '2026-12-10 20:00:41,112 fail2ban.filter         [1391]: INFO    [postfix] Ignore 192.168.32.206 by ip',
      ),
    ).toMatchObject({ event: 'ignore', jail: 'postfix', ip: '192.168.32.206' });
    expect(
      parseLine(
        '2026-12-10 20:00:41,112 fail2ban.filter         [1391]: INFO    [web] Ignore 2001:db8::1 by ignoreself rule',
      ),
    ).toMatchObject({ event: 'ignore', ip: '2001:db8::1' });
    // No space between the logger and its pid
    expect(parseLine(LINES[5] as string)).toMatchObject({
      logger: 'fail2ban.filterpyinotify',
      jail: null,
      event: null,
      message: 'Unable to retrieve Watch object',
    });
    expect(parseLine('  File "/usr/lib/python3/dist-packages/fail2ban/server.py", line 3')).toBeNull();
  });

  it('finds the machine offset from the last line and the file time', () => {
    const last = Date.UTC(2026, 11, 5, 22, 30, 42);
    // +01:00: the line says 22:30 local, the file was written at 21:30 UTC (a second later)
    expect(offsetOf(last, last - 3600_000 + 1000)).toBe(3600_000);
    expect(offsetOf(last, last)).toBe(0);
    expect(offsetOf(null, last)).toBe(0);
    // A file touched days later says nothing about the zone
    expect(offsetOf(last, last - 3 * 86_400_000)).toBe(0);
  });
});

describe('reading the file', () => {
  let dir = '';
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reads the rotated file first and puts times back to UTC', async () => {
    dir = await mkdtemp(join(tmpdir(), 'bvr-log-'));
    const path = join(dir, 'fail2ban.log');
    await writeFile(`${path}.1`, `${LINES[0]}\n`);
    await writeFile(path, `${LINES[4]}\nnot a line\n`);
    // Written at 00:46:30 local, +01:00
    const written = new Date(Date.UTC(2026, 11, 4, 23, 46, 30));
    await utimes(path, written, written);
    const lines = (await readLog(path)) ?? [];
    expect(lines.map((l) => [l.event, new Date(l.time).toISOString()])).toEqual([
      ['found', '2026-12-04T23:10:29.271Z'],
      ['ban', '2026-12-04T23:46:29.770Z'],
    ]);
    expect(await readLog(join(dir, 'missing.log'))).toBeNull();
  });
});

const line = (over: Partial<LogLine>): LogLine => ({
  time: 0,
  logger: 'fail2ban.filter',
  level: 'INFO',
  message: '',
  jail: 'sshd',
  ip: '203.0.113.5',
  event: 'found',
  ...over,
});

describe('search', () => {
  const lines = [
    line({ time: 1, message: '[sshd] Found 203.0.113.5' }),
    line({ time: 2, ip: '198.51.100.7', jail: 'nginx', message: '[nginx] Found 198.51.100.7' }),
    line({ time: 3, logger: 'fail2ban.actions', level: 'NOTICE', event: 'ban', message: '[sshd] Ban 203.0.113.5' }),
    line({ time: 4, ip: null, jail: null, event: null, level: 'WARNING', message: 'Unable to retrieve Watch object' }),
  ];
  const times = (r: { lines: LogLine[] }) => r.lines.map((l) => l.time);

  it('filters newest first and pages with before', () => {
    expect(times(searchLog(lines, { limit: 10 }))).toEqual([4, 3, 2, 1]);
    expect(searchLog(lines, { limit: 2 })).toMatchObject({ more: true });
    expect(times(searchLog(lines, { limit: 10, before: 3 }))).toEqual([2, 1]);
    expect(times(searchLog(lines, { limit: 10, ip: '203.0.113.0/24' }))).toEqual([3, 1]);
    expect(times(searchLog(lines, { limit: 10, jail: 'nginx' }))).toEqual([2]);
    expect(times(searchLog(lines, { limit: 10, level: 'WARNING' }))).toEqual([4]);
    expect(times(searchLog(lines, { limit: 10, events: true }))).toEqual([3, 2, 1]);
    expect(times(searchLog(lines, { limit: 10, q: 'watch' }))).toEqual([4]);
  });
});

describe('attempts', () => {
  const now = 1_000_000_000;
  it('counts the filter lines in the window, from the last ban on', () => {
    const lines = [
      // Outside sshd's 600 s window
      line({ time: now - 700_000 }),
      line({ time: now - 500_000 }),
      line({ time: now - 400_000, logger: 'fail2ban.actions', event: 'ban' }),
      line({ time: now - 300_000 }),
      line({ time: now - 200_000 }),
      // The observer repeats it
      line({ time: now - 200_000, logger: 'fail2ban.observer' }),
      line({ time: now - 100_000, ip: '198.51.100.7' }),
      // A jail not running
      line({ time: now - 100_000, jail: 'old' }),
    ];
    expect(countAttempts(lines, { sshd: 600 }, now)).toEqual([
      { jail: 'sshd', ip: '203.0.113.5', count: 2, last: now - 200_000 },
      { jail: 'sshd', ip: '198.51.100.7', count: 1, last: now - 100_000 },
    ]);
  });
});
