import { open, stat } from 'node:fs/promises';
import type { Attempt, LogEvent, LogLine, LogQuery, LogResult } from '../shared/logs.ts';
import { ipRange, overlaps } from './ipRange.ts';

// fail2ban.log, as fail2ban writes it:
// 2026-12-05 00:46:29,770 fail2ban.actions        [1391]: NOTICE  [npm-auth] Ban 35.233.84.7
// Times are in the machine's local time, which a container (UTC) does not share: the offset comes
// from the file's last line against its modification time.

// The newest part of each file only: a busy machine writes a few MB a day
export const LOG_TAIL_BYTES = 8 * 1024 * 1024;
const QUARTER_HOUR_MS = 15 * 60 * 1000;
const MAX_OFFSET_MS = 14 * 60 * 60 * 1000;

type Parsed = Omit<LogLine, 'time'> & { naive: number };

// "2026-12-05 00:46:29,770" read as if UTC: the true time is this minus the machine's offset
function naiveTime(text: string) {
  if (text.length < 23 || text[4] !== '-' || text[10] !== ' ' || text[19] !== ',') return null;
  const ms = Date.parse(`${text.slice(0, 10)}T${text.slice(11, 19)}.${text.slice(20, 23)}Z`);
  return Number.isNaN(ms) ? null : ms;
}

const EVENTS: [string, LogEvent][] = [
  ['Restore Ban ', 'restore'],
  ['Ban ', 'ban'],
  ['Unban ', 'unban'],
  ['Found ', 'found'],
  // An address of ignoreip, the machine's own (ignoreself) or cleared by ignorecommand: never banned
  ['Ignore ', 'ignore'],
];

// "[sshd] Found 1.2.3.4 - 2026-12-05 00:10:29", "[sshd] Ban 1.2.3.4", "[sshd] 1.2.3.4 already banned",
// "[sshd] Ignore 1.2.3.4 by ip"
function eventOf(message: string): Pick<LogLine, 'jail' | 'ip' | 'event'> {
  if (!message.startsWith('[')) return { jail: null, ip: null, event: null };
  const close = message.indexOf('] ');
  if (close < 2) return { jail: null, ip: null, event: null };
  const jail = message.slice(1, close);
  const rest = message.slice(close + 2);
  for (const [prefix, event] of EVENTS) {
    if (rest.startsWith(prefix)) {
      const ip = rest.slice(prefix.length).split(/[\s,]/, 1)[0] ?? '';
      return { jail: jail.slice(0, 128), ip: ip.slice(0, 64) || null, event };
    }
  }
  if (rest.endsWith(' already banned')) {
    return { jail: jail.slice(0, 128), ip: rest.split(' ', 1)[0]?.slice(0, 64) ?? null, event: 'already' };
  }
  return { jail: jail.slice(0, 128), ip: null, event: null };
}

export function parseLine(line: string): Parsed | null {
  const naive = naiveTime(line);
  if (naive === null) return null;
  // "fail2ban.actions        [1391]: NOTICE  message"
  const head = line.slice(24);
  const pid = head.indexOf('[');
  const colon = head.indexOf(']: ', pid);
  if (pid < 1 || colon < 0) return null;
  const logger = head.slice(0, pid).trim();
  const body = head.slice(colon + 3).trimStart();
  const space = body.indexOf(' ');
  const level = space < 0 ? body : body.slice(0, space);
  const message = space < 0 ? '' : body.slice(space).trim();
  // Bounded as the agent's answer is checked: one odd line must not void the whole page
  return {
    naive,
    logger: logger.slice(0, 64),
    level: level.slice(0, 16),
    message: message.slice(0, 2000),
    ...eventOf(message),
  };
}

// The machine's offset from UTC, to the quarter hour: 0 when the log says nothing usable
export function offsetOf(lastNaive: number | null, modifiedMs: number) {
  if (lastNaive === null) return 0;
  const offset = Math.round((lastNaive - modifiedMs) / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
  return Math.abs(offset) <= MAX_OFFSET_MS ? offset : 0;
}

// The last bytes of a file, cut to whole lines
async function tail(path: string, bytes: number) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    await file.read(buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start === 0 ? text : text.slice(text.indexOf('\n') + 1);
  } catch {
    return '';
  } finally {
    await file.close();
  }
}

// The last read, kept while the file has not changed: pages and refreshes do not read it again
let last: { path: string; key: string; lines: LogLine[] } | null = null;

// Oldest first, the rotated file (.1, still plain text) before the current one
export async function readLog(path: string): Promise<LogLine[] | null> {
  let modified: number;
  let key: string;
  try {
    const info = await stat(path);
    modified = info.mtimeMs;
    key = `${info.mtimeMs}:${info.size}`;
  } catch {
    return null;
  }
  if (last?.path === path && last.key === key) return last.lines;
  const older = await tail(`${path}.1`, LOG_TAIL_BYTES).catch(() => '');
  const current = await tail(path, LOG_TAIL_BYTES).catch(() => '');
  const parsed: Parsed[] = [];
  for (const line of `${older}\n${current}`.split('\n')) {
    const row = parseLine(line);
    if (row) parsed.push(row);
  }
  const offset = offsetOf(parsed.at(-1)?.naive ?? null, modified);
  const lines = parsed.map(({ naive, ...row }) => ({ time: naive - offset, ...row }));
  last = { path, key, lines };
  return lines;
}

// The connector side, where fail2ban runs: logTarget asks fail2ban where it writes
export function logReader(logTarget: () => Promise<string | null>) {
  const linesOf = async () => {
    const path = await logTarget().catch(() => null);
    const lines = path?.startsWith('/') ? await readLog(path) : null;
    return { path, lines };
  };
  return {
    logLines: async (query: LogQuery): Promise<LogResult> => {
      const { path, lines } = await linesOf();
      if (!lines) return { path, readable: false, lines: [], more: false };
      return { path, readable: true, ...searchLog(lines, query) };
    },
    attempts: async (windows: Record<string, number>) => {
      const { lines } = await linesOf();
      return lines ? { readable: true, attempts: countAttempts(lines, windows) } : { readable: false, attempts: [] };
    },
  };
}

const ATTEMPTS_MAX = 500;

// Each filter asked for, as one test per line
function lineFilters(query: LogQuery) {
  const tests: ((line: LogLine) => boolean)[] = [];
  const { before, jail, level, events, ip, q } = query;
  if (before !== undefined) tests.push((line) => line.time < before);
  if (jail) tests.push((line) => line.jail === jail);
  if (level) tests.push((line) => line.level === level);
  if (events) tests.push((line) => line.event !== null);
  if (ip) tests.push(matcherOf(ip));
  const text = q?.toLowerCase();
  if (text) tests.push((line) => line.message.toLowerCase().includes(text) || line.logger.includes(text));
  return tests;
}

// Newest first, page by page
export function searchLog(lines: LogLine[], query: LogQuery) {
  const tests = lineFilters(query);
  const found: LogLine[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as LogLine;
    if (!tests.every((test) => test(line))) continue;
    if (found.length === query.limit) return { lines: found, more: true };
    found.push(line);
  }
  return { lines: found, more: false };
}

// An address matches its own lines; a network, the lines of the addresses it holds
function matcherOf(ip: string) {
  const range = ipRange(ip);
  return (line: LogLine) => {
    if (!line.ip) return false;
    if (line.ip === ip) return true;
    const own = range && ipRange(line.ip);
    return own ? overlaps(range, own) : false;
  };
}

// What fail2ban is counting now: "Found" lines of its filters since the window opened, reset by a ban
export function countAttempts(lines: LogLine[], windows: Record<string, number>, now = Date.now()): Attempt[] {
  const counts = new Map<string, Attempt>();
  for (const line of lines) {
    if (!line.jail || !line.ip) continue;
    const findtime = windows[line.jail];
    if (findtime === undefined || line.time < now - findtime * 1000) continue;
    const key = `${line.jail} ${line.ip}`;
    if (line.event === 'ban' || line.event === 'restore') counts.delete(key);
    // The observer repeats each failure ("Found 1.2.3.4, bad"): the filter's line is the one
    if (line.event !== 'found' || !line.logger.startsWith('fail2ban.filter')) continue;
    const seen = counts.get(key);
    counts.set(key, { jail: line.jail, ip: line.ip, count: (seen?.count ?? 0) + 1, last: line.time });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, ATTEMPTS_MAX);
}
