import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type FilterTestResult,
  type JailConfig,
  type JailSettings,
  type JailSettingsChange,
  LOGLEVELS,
  type Loglevel,
  USEDNS,
} from '../../shared/fail2ban.ts';

type Section = Record<string, string>;

// Not jails: [DEFAULT] holds inherited values, the others are fail2ban's own
const RESERVED = new Set(['DEFAULT', 'INCLUDES', 'Init', 'Definition']);
const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

function readIni(file: string, sections: Map<string, Section>) {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return; // jail.local and jail.d are optional
  }
  let current: Section | undefined;
  let lastKey = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*[#;].*$/, '').replace(/\s+[#;].*$/, '');
    if (!line.trim()) {
      lastKey = '';
      continue;
    }
    if (/^\s/.test(line) && current && lastKey) {
      current[lastKey] = `${current[lastKey]} ${line.trim()}`;
      continue;
    }
    // Section names keep their case: fail2ban treats sshd and SSHD as two jails
    const name = line.match(/^\[([^\]]+)\]\s*$/)?.[1];
    if (name) {
      current = sections.get(name) ?? {};
      sections.set(name, current);
      lastKey = '';
      continue;
    }
    // The dot too: bantime.increment, bantime.maxtime and the like are settings of their own
    const pair = /^([\w.-]+)\s*=(.*)$/.exec(line);
    if (pair?.[1] && current) {
      lastKey = pair[1].toLowerCase();
      current[lastKey] = (pair[2] ?? '').trim();
    }
  }
}

// 10m, 1h, 1d, -1 (permanent). Compound values like 1h30m are not read, they give null.
export function parseDuration(value: string | undefined) {
  const match = value?.trim().match(/^(-?\d+(?:\.\d+)?)\s*([smhdw])?$/i);
  if (!match?.[1]) return null;
  const amount = Number(match[1]);
  return amount < 0 ? amount : Math.round(amount * (UNITS[(match[2] ?? 's').toLowerCase()] ?? 1));
}

// Sections of these files, later ones overriding earlier ones key by key; missing files skipped
export function readIniSections(files: string[]) {
  const sections = new Map<string, Section>();
  for (const file of files) readIni(file, sections);
  return sections;
}

// jail.conf, jail.d/*.conf, jail.local, jail.d/*.local: fail2ban's override order. `skip`: a jail.d
// file left out
export function readJailSections(confDir: string, skip?: string) {
  let dropIns: string[] = [];
  try {
    dropIns = readdirSync(join(confDir, 'jail.d'))
      .filter((f) => f !== skip)
      .sort();
  } catch {
    // no jail.d
  }
  const inDir = (ext: string) => dropIns.filter((f) => f.endsWith(ext)).map((f) => join(confDir, 'jail.d', f));
  return readIniSections([
    join(confDir, 'jail.conf'),
    ...inDir('.conf'),
    join(confDir, 'jail.local'),
    ...inDir('.local'),
  ]);
}

// shortcut: action names are not resolved, add them with the firewall audit
export function readJailConfigs(confDir: string): JailConfig[] {
  const sections = readJailSections(confDir);
  const defaults = sections.get('DEFAULT') ?? {};
  return [...sections]
    .filter(([name]) => !RESERVED.has(name))
    .map(([name, section]) => {
      const value = (key: string) => section[key] ?? defaults[key];
      const maxretry = Number.parseInt(value('maxretry') ?? '', 10);
      return {
        name,
        // fail2ban's own default: a jail runs only when asked to
        enabled: ['true', 'yes', '1', 'on'].includes((value('enabled') ?? 'false').toLowerCase()),
        // %(mode)s and the like, from the jail then [DEFAULT]; unknown ones stay as written
        filter:
          value('filter')?.replace(/%\((\w+)\)s/g, (raw, key: string) =>
            key === '__name__' ? name : (value(key.toLowerCase()) ?? raw),
          ) ?? null,
        bantime: parseDuration(value('bantime')),
        findtime: parseDuration(value('findtime')),
        maxretry: Number.isNaN(maxretry) ? null : maxretry,
        logpath: value('logpath') ?? null,
        port: value('port') ?? null,
      };
    });
}

// BanviewR's own drop-in, read last by fail2ban (zz-, .local): its changes win, the files it ships
// and the admin's jail.local are never touched. Remove a line, or the file, to go back to them.
export const OVERRIDES_FILE = 'zz-banviewr.local';
const OVERRIDES_HEADER = {
  'jail.d': [
    '# Written by BanviewR: jail settings changed from its web UI or API.',
    '# Change them there; removing a line here goes back to jail.conf and jail.local.',
    '',
  ].join('\n'),
  'fail2ban.d': [
    "# Written by BanviewR: fail2ban's log level changed from its web UI or API.",
    '# Change it there; removing a line here goes back to fail2ban.conf and fail2ban.local.',
    '',
  ].join('\n'),
};

// Values are numbers, levels or checked addresses, and section names are checked: nothing here can break the file
// jail.d holds one section per jail, fail2ban.d the [Definition] of fail2ban itself. null takes a key out.
export function writeJailOverrides(
  confDir: string,
  jail: string,
  values: Record<string, string | null>,
  folder: keyof typeof OVERRIDES_HEADER = 'jail.d',
) {
  const dir = join(confDir, folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, OVERRIDES_FILE);
  const sections = new Map<string, Section>();
  readIni(file, sections);
  const section = { ...(sections.get(jail) ?? {}) };
  for (const [key, value] of Object.entries(values)) {
    if (value === null) delete section[key];
    else section[key] = value;
  }
  if (Object.keys(section).length) sections.set(jail, section);
  else sections.delete(jail);
  const body = [...sections]
    .map(([name, section]) => [`[${name}]`, ...Object.entries(section).map(([k, v]) => `${k} = ${v}`), ''].join('\n'))
    .join('\n');
  // Written aside then renamed: fail2ban never reads half a file
  const temp = `${file}.tmp`;
  writeFileSync(temp, OVERRIDES_HEADER[folder] + body, { mode: 0o644 });
  renameSync(temp, file);
}

// The ignore list a jail gets without BanviewR's drop-in: what %(known/ignoreip)s stands for there,
// its own ignoreip from the other files, else [DEFAULT]'s
export function inheritedIgnoreip(confDir: string, jail: string) {
  const sections = readJailSections(confDir, OVERRIDES_FILE);
  const value = sections.get(jail)?.ignoreip ?? sections.get('DEFAULT')?.ignoreip ?? '';
  return value.split(/[\s,]+/).filter(Boolean);
}

// The ignoreip BanviewR writes for a jail: what it added after the list the config gives, so a change
// of jail.local still reaches the jail. Never in [DEFAULT]: known/ there makes fail2ban loop.
export const followingIgnoreip = (added: string[]) => (added.length ? `%(known/ignoreip)s ${added.join(' ')}` : null);

// %(known/ignoreip)s with no ignoreip anywhere before it breaks fail2ban's whole config: an empty one,
// read first, is there in case jail.local has none or loses its line. jail.conf's own would be
// replaced by it, so none is written then.
const IGNORE_FALLBACK_FILE = '00-banviewr.conf';
export function writeIgnoreFallback(confDir: string) {
  const file = join(confDir, 'jail.d', IGNORE_FALLBACK_FILE);
  if (existsSync(file)) return;
  if (readIniSections([join(confDir, 'jail.conf')]).get('DEFAULT')?.ignoreip !== undefined) return;
  mkdirSync(join(confDir, 'jail.d'), { recursive: true });
  const text = [
    '# Written by BanviewR: an empty ignore list, read first, so its %(known/ignoreip)s lines',
    '# always find one. jail.local and the other files still win over it.',
    '',
    '[DEFAULT]',
    'ignoreip =',
    '',
  ].join('\n');
  writeFileSync(file, text, { mode: 0o644 });
}

// The text of BanviewR's jail.d drop-in with some keys of one jail set: the other lines stay as they are
export function setIniKeys(text: string, section: string, values: Record<string, string>) {
  const lines = text === '' ? OVERRIDES_HEADER['jail.d'].split('\n') : text.split('\n');
  const start = lines.findIndex((l) => l.trim() === `[${section}]`);
  if (start === -1) {
    while (lines.length && lines.at(-1) === '') lines.pop();
    const added = Object.entries(values).map(([k, v]) => `${k} = ${v}`);
    const header = `[${section}]`;
    return `${[...lines, '', header, ...added].join('\n')}\n`;
  }
  let end = lines.findIndex((l, i) => i > start && /^\[[^\]]+\]\s*$/.test(l));
  if (end === -1) end = lines.length;
  const body: string[] = [];
  let skipping = false;
  for (const line of lines.slice(start + 1, end)) {
    const key = /^([\w.]+)\s*=/.exec(line)?.[1];
    // A key set here goes, with the indented lines that continue its value
    if (key) skipping = key in values;
    else if (!/^\s+\S/.test(line)) skipping = false;
    if (!skipping) body.push(line);
  }
  while (body.length && body.at(-1) === '') body.pop();
  const added = Object.entries(values).map(([k, v]) => `${k} = ${v}`);
  const tail = lines.slice(end);
  return [...lines.slice(0, start + 1), ...body, ...added, ...(tail.length ? ['', ...tail] : [''])].join('\n');
}

// "Current logging level is 'INFO'", or the bare level
export function parseLoglevel(output: string): Loglevel | null {
  const word = output.trim().split(/\s+/).at(-1)?.replaceAll("'", '');
  return LOGLEVELS.find((l) => l === word) ?? null;
}

// fail2ban's names for the extra jail settings, in the order of jailExtraKeys
export const EXTRA_KEYS = ['bantime.increment', 'bantime.factor', 'bantime.maxtime', 'usedns'] as const;

// fail2ban answers "True", "2", "604800" or "None", "warn"; anything else is left out
export function parseJailExtras(raw: Record<'increment' | 'factor' | 'maxtime' | 'usedns', string | undefined>) {
  const extras: Pick<JailSettings, 'increment' | 'factor' | 'maxtime' | 'usedns'> = {};
  if (raw.increment === 'True' || raw.increment === 'False') extras.increment = raw.increment === 'True';
  const factor = Number(raw.factor);
  if (raw.factor !== undefined && raw.factor !== '' && Number.isFinite(factor)) extras.factor = factor;
  if (raw.maxtime === 'None') extras.maxtime = null;
  else if (raw.maxtime !== undefined && /^\d+$/.test(raw.maxtime)) extras.maxtime = Number(raw.maxtime);
  const usedns = USEDNS.find((v) => v === raw.usedns);
  if (usedns) extras.usedns = usedns;
  return extras;
}

// The extra settings of a change, as fail2ban's key and value
export function jailExtraChanges(change: JailSettingsChange): [string, string][] {
  const pairs: [string, string][] = [];
  if (change.increment !== undefined) pairs.push(['bantime.increment', change.increment ? 'true' : 'false']);
  if (change.factor !== undefined) pairs.push(['bantime.factor', String(change.factor)]);
  if (change.maxtime !== undefined) pairs.push(['bantime.maxtime', String(change.maxtime)]);
  if (change.usedns !== undefined) pairs.push(['usedns', change.usedns]);
  return pairs;
}

// "These IP addresses/networks are ignored:" then one "|- " or "`- " line each
export const parseIgnoreList = (text: string) =>
  text
    .split('\n')
    .map((line) => line.match(/^\s*[|`]-\s*(\S+)/)?.[1])
    .filter((ip): ip is string => Boolean(ip));

const LINES_SHOWN = 200;

// fail2ban-regex's report: the summary line, hits per regex, then the matched and missed lines
export function parseFilterTest(filter: string, text: string): FilterTestResult {
  const out = text.split('\n');
  const error = out.findIndex((l) => l.startsWith('ERROR'));
  const counts = text.match(/Lines: (\d+) lines, (\d+) ignored, (\d+) matched, (\d+) missed/);
  const block = (title: string) => {
    const start = out.findIndex((l) => l.startsWith(`|- ${title}`));
    if (start === -1) return [];
    const lines: string[] = [];
    for (const line of out.slice(start + 1)) {
      if (!line.startsWith('|  ')) break;
      if (lines.length < LINES_SHOWN) lines.push(line.slice(3));
    }
    return lines;
  };
  const failregex = out.findIndex((l) => l.startsWith('Failregex:'));
  const regexes: FilterTestResult['regexes'] = [];
  for (const line of failregex === -1 ? [] : out.slice(failregex + 1)) {
    if (line.startsWith('`-')) break;
    const hit = line.match(/^\|\s+\d+\) \[(\d+)\] (.*)$/);
    if (hit?.[2]) regexes.push({ regex: hit[2], hits: Number(hit[1]) });
  }
  return {
    filter,
    lines: Number(counts?.[1] ?? 0),
    ignored: Number(counts?.[2] ?? 0),
    matched: Number(counts?.[3] ?? 0),
    missed: Number(counts?.[4] ?? 0),
    regexes,
    matchedLines: block('Matched line(s)'),
    missedLines: block('Missed line(s)'),
    error:
      error === -1
        ? null
        : out
            .slice(error, error + 2)
            .join(' ')
            .replace(/^ERROR:\s*/, '')
            .slice(0, 300),
  };
}
