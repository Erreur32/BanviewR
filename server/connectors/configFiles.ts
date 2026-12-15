import { constants } from 'node:fs';
import { access, lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CONFIG_FILE_MAX,
  type ConfigDir,
  type ConfigFile,
  configFileName,
  EDITABLE_DIRS,
} from '../../shared/config.ts';
import { AppError } from '../appError.ts';

// fail2ban's config as the editor sees it: jail.conf and jail.local, then jail.d and filter.d.
// action.d stays out: its files hold the root commands fail2ban runs.

type EditableDir = (typeof EDITABLE_DIRS)[number];
const TOP_FILES = ['jail.conf', 'jail.local'];

// Checked names only, joined under the config folder: no way out of it
export function configPath(confDir: string, dir: ConfigDir, name: string) {
  if (!configFileName.safeParse(name).success) throw new AppError('VALIDATION', 'Invalid file name');
  if (dir === '' && !TOP_FILES.includes(name)) throw new AppError('NOT_FOUND', 'File not found');
  return join(confDir, dir, name);
}

export const isEditable = (dir: ConfigDir, name: string): dir is EditableDir =>
  (EDITABLE_DIRS as readonly string[]).includes(dir) && name.endsWith('.local');

export async function writableDirs(confDir: string) {
  const dirs: EditableDir[] = [];
  for (const dir of EDITABLE_DIRS) {
    try {
      await access(join(confDir, dir), constants.W_OK);
      dirs.push(dir);
    } catch {
      // missing or mounted read-only
    }
  }
  return dirs;
}

// Regular files only: a link could point anywhere on the machine
async function regularSize(file: string) {
  try {
    const info = await lstat(file);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

export async function listConfigFiles(confDir: string) {
  const writable = await writableDirs(confDir);
  const files: ConfigFile[] = [];
  const add = async (dir: ConfigDir, name: string) => {
    if (!configFileName.safeParse(name).success) return;
    const size = await regularSize(join(confDir, dir, name));
    if (size === null) return;
    files.push({ dir, name, size, editable: isEditable(dir, name) && writable.includes(dir as EditableDir) });
  };
  for (const name of TOP_FILES) await add('', name);
  for (const dir of EDITABLE_DIRS) {
    const names = await readdir(join(confDir, dir)).catch(() => [] as string[]);
    for (const name of names.sort()) await add(dir, name);
  }
  return { files, writable };
}

// What stands for a hidden value: a file still holding it cannot be saved
export const MASKED = '********(hidden by BanviewR)';
const SECRET_WORDS = [
  'pass',
  'secret',
  'token',
  'apikey',
  'api_key',
  'credential',
  'webhook',
  'authorization',
  'bearer',
];
// Values that carry their secret whatever their key is called: a user:password@ in an address, and
// the addresses that are themselves the secret (Slack, Discord, Telegram bot)
const SECRET_VALUES = [
  /\/\/[^\s/@:]*:[^\s/@]*@/,
  /hooks\.slack\.com\//i,
  /\/api\/webhooks\//i,
  /api\.telegram\.org\/bot/i,
];
const looksSecret = (key: string, value: string) => {
  const text = `${key} ${value}`.toLowerCase();
  return (
    key.endsWith('key') ||
    SECRET_WORDS.some((word) => text.includes(word)) ||
    SECRET_VALUES.some((pattern) => pattern.test(value))
  );
};

// fail2ban's jail files can hold API keys and mail passwords, often as action parameters
// (action = abuseipdb[abuseipdb_apikey="..."]): such values never leave the machine. The keys
// the editor may write never hold one, and filters hold regexes only.
export function maskSecrets(dir: ConfigDir, content: string) {
  if (dir === 'filter.d') return content;
  let hiding = false;
  let keyAllowed = false;
  return scanIni(content)
    .map((line) => {
      if (line.kind === 'key') {
        keyAllowed = JAIL_KEYS.has(line.key);
        hiding = !keyAllowed && looksSecret(line.key, line.value);
      } else if (line.kind === 'header') hiding = false;
      // A secret on a following line hides it, and the rest of that value
      else if (line.kind === 'more' && !keyAllowed && looksSecret('', line.value)) hiding = true;
      if (!hiding || (line.kind !== 'key' && line.kind !== 'more')) return line.raw;
      return line.kind === 'key'
        ? `${line.raw.slice(0, line.valueAt)}${MASKED}`
        : `${' '.repeat(line.indent)}${MASKED}`;
    })
    .join('\n');
}

export async function readConfigFile(confDir: string, dir: ConfigDir, name: string) {
  const file = configPath(confDir, dir, name);
  const size = await regularSize(file);
  if (size === null) throw new AppError('NOT_FOUND', 'File not found');
  if (size > CONFIG_FILE_MAX) throw new AppError('VALIDATION', 'File too large to show');
  return maskSecrets(dir, await readFile(file, 'utf8'));
}

// Written aside then renamed: fail2ban never reads half a file
export async function writeAtomic(file: string, content: string) {
  const temp = `${file}.bvr-tmp`;
  await rm(temp, { force: true });
  // wx: created here, never through a link someone left in its place
  await writeFile(temp, content, { mode: 0o644, flag: 'wx' });
  await rename(temp, file);
}

// What the file held before a change, to put it back if fail2ban does not take the new one
// Refuses a link or a folder in the file's place
export async function snapshot(file: string) {
  const info = await lstat(file).catch(() => null);
  if (!info) return null;
  if (!info.isFile()) throw new AppError('FORBIDDEN', 'Not a regular file');
  return readFile(file, 'utf8');
}

// What a jail.d file may set from the web. Everything else is refused: action, banaction and their
// parameters, ignorecommand, bantime.formula (Python), port, destemail and the like all end up in
// commands fail2ban runs as root, so writing them would mean running anything on the machine.
const JAIL_KEYS = new Set([
  'enabled',
  'filter',
  'logpath',
  'port',
  'backend',
  'maxretry',
  'findtime',
  'bantime',
  'bantime.increment',
  'bantime.factor',
  'bantime.multipliers',
  'bantime.maxtime',
  'bantime.rndtime',
  'bantime.overalljails',
  'ignoreip',
  'ignoreself',
  'usedns',
  'logencoding',
  'journalmatch',
  'maxlines',
  'maxmatches',
  'mode',
]);
// Shell characters, quotes and tags have no place in these values; %(x_log)s from paths-*.conf is fine
const UNSAFE_VALUE = /[;|&$`<>"'\\]|%\((?!\w+_(log|logs|backend)\)s)/;
// Ports go into the firewall commands of the actions: names, numbers, ranges and commas only, no space
const PORT_VALUE = /^[\w,:-]+$/;
// Names of filter.d files, one by one: no path, no way out of the folder
const includesFiles = (value: string) =>
  value
    .trim()
    .split(/\s+/)
    .every((name) => /^[\w-][\w.-]*$/.test(name) && (name.endsWith('.conf') || name.endsWith('.local')));
const FILTER_SECTIONS = new Set(['includes', 'definition', 'init']);

type Scanned =
  | { kind: 'skip' | 'header'; raw: string; n: number; section: string; key: ''; value: ''; indent: number; valueAt: 0 }
  | {
      kind: 'key' | 'more';
      raw: string;
      n: number;
      section: string;
      key: string;
      value: string;
      indent: number;
      valueAt: number;
    };

// The lines of an ini file as fail2ban's parser (Python's configparser) reads them: a line is the
// rest of a value only when indented deeper than the key it follows; otherwise, indented or not,
// it is a new key or a section. Comments and blank lines leave the value open. No regex: a long
// line costs one pass.
function scanIni(content: string): Scanned[] {
  let section = '';
  let keyIndent: number | null = null;
  return content.split('\n').map((raw, i) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const text = line.trim();
    const indent = line.length - line.trimStart().length;
    const base = { raw, n: i + 1, indent };
    if (!text || text.startsWith('#') || text.startsWith(';')) {
      return { ...base, kind: 'skip', section, key: '', value: '', valueAt: 0 };
    }
    if (keyIndent !== null && indent > keyIndent) {
      return { ...base, kind: 'more', section, key: '', value: text, valueAt: indent };
    }
    if (text.startsWith('[') && text.includes(']')) {
      section = text.slice(1, text.indexOf(']')).trim().toLowerCase();
      keyIndent = null;
      return { ...base, kind: 'header', section, key: '', value: '', valueAt: 0 };
    }
    keyIndent = indent;
    // configparser splits on the first = or :
    const cut = [line.indexOf('='), line.indexOf(':')].filter((at) => at >= 0);
    if (cut.length === 0) return { ...base, kind: 'key', section, key: '', value: text, valueAt: line.length };
    const at = Math.min(...cut);
    const rest = line.slice(at + 1);
    return {
      ...base,
      kind: 'key',
      section,
      key: line.slice(0, at).trim().toLowerCase(),
      value: rest.trim(),
      valueAt: at + 1 + (rest.length - rest.trimStart().length),
    };
  });
}

type Line = { n: number; section: string; key: string | null; value: string };

const iniLines = (content: string): Line[] =>
  scanIni(content)
    .filter((l) => l.kind === 'key' || l.kind === 'more')
    .map((l) => ({ n: l.n, section: l.section, key: l.kind === 'key' ? l.key : null, value: l.value }));

// Refuses a file the editor must not write, saying which line and why
export function checkConfigContent(dir: EditableDir, content: string) {
  if (content.includes(MASKED)) {
    throw new AppError(
      'VALIDATION',
      'Not saved: the file still holds a value hidden by BanviewR, change it on the machine',
    );
  }
  const problems: string[] = [];
  let lastKey: string | null = null;
  for (const line of iniLines(content)) {
    const key = line.key ?? lastKey;
    if (line.key) lastKey = line.key;
    if (!line.section) problems.push(`line ${line.n}: outside a [section]`);
    else if (dir === 'jail.d') {
      if (line.section === 'includes') problems.push(`line ${line.n}: [INCLUDES] is not allowed in jail.d`);
      else if (!key || !JAIL_KEYS.has(key)) problems.push(`line ${line.n}: "${key || line.value}" cannot be set here`);
      else if (UNSAFE_VALUE.test(line.value)) problems.push(`line ${line.n}: characters not allowed in ${key}`);
      else if (key === 'port' && !PORT_VALUE.test(line.value.trim())) {
        problems.push(`line ${line.n}: a port is a name, a number or a range, separated by commas`);
      }
    } else if (!FILTER_SECTIONS.has(line.section)) {
      problems.push(`line ${line.n}: unknown section [${line.section}]`);
    } else if (line.section === 'includes' && !includesFiles(line.value)) {
      problems.push(`line ${line.n}: includes take file names of filter.d only`);
    }
  }
  if (problems.length) throw new AppError('VALIDATION', `Not saved: ${problems.slice(0, 5).join('; ')}`);
}

type SplitEntry = {
  jail: string;
  file: string;
  keys: string[];
  kept: string[];
  skipped: 'EXISTS' | 'NAME' | 'NO_KEYS' | null;
  content: string;
};

// jail.local cut into one jail.d/<jail>.local per jail, as the editor may write them: only the keys of
// JAIL_KEYS with values it accepts are copied, verbatim, continuation lines included; actions, their
// parameters and anything else stay in jail.local alone. jail.d is read after jail.local, so fail2ban
// runs the same values. Works on the masked copy too: these keys are never masked.
export function planJailLocalSplit(jailLocal: string, inJailD: ReadonlySet<string>, note: string): SplitEntry[] {
  const jails = new Map<string, { lines: string[]; keys: string[]; kept: string[] }>();
  let current: { lines: string[]; keys: string[]; kept: string[] } | null = null;
  let pending: { key: string; lines: string[]; values: string[] } | null = null;
  const flush = () => {
    if (!current || !pending) return;
    const { key, lines, values } = pending;
    const safe =
      JAIL_KEYS.has(key) &&
      values.every((v) => !UNSAFE_VALUE.test(v)) &&
      (key !== 'port' || PORT_VALUE.test(values.join(' ').trim()));
    if (safe) {
      current.lines.push(...lines);
      if (!current.keys.includes(key)) current.keys.push(key);
    } else if (!current.kept.includes(key)) current.kept.push(key);
    pending = null;
  };
  for (const line of scanIni(jailLocal)) {
    if (line.kind === 'header') {
      flush();
      const raw = line.raw.trim();
      const name = raw.slice(1, raw.indexOf(']')).trim();
      // [DEFAULT] and [INCLUDES] belong to the whole file: they stay there
      if (line.section === 'default' || line.section === 'includes') current = null;
      else {
        current = jails.get(name) ?? { lines: [], keys: [], kept: [] };
        jails.set(name, current);
      }
    } else if (line.kind === 'key') {
      flush();
      if (current) pending = { key: line.key, lines: [line.raw.trimStart()], values: [line.value] };
    } else if (line.kind === 'more' && pending) {
      pending.lines.push(line.raw);
      pending.values.push(line.value);
    }
  }
  flush();
  return [...jails].map(([jail, { lines, keys, kept }]) => {
    const file = `${jail}.local`;
    const content = `${note}\n[${jail}]\n${lines.join('\n')}\n`;
    let skipped: SplitEntry['skipped'] = null;
    if (!configFileName.safeParse(file).success) skipped = 'NAME';
    else if (inJailD.has(file)) skipped = 'EXISTS';
    else if (lines.length === 0) skipped = 'NO_KEYS';
    else {
      try {
        checkConfigContent('jail.d', content);
      } catch {
        skipped = 'NO_KEYS';
      }
    }
    return { jail, file, keys, kept, skipped, content };
  });
}

// The filters a jail file names (filter = sshd[mode=aggressive] gives sshd), once each; values
// built from %(...)s or holding anything but a file name are left out
export function filtersNamed(content: string) {
  const names = new Set<string>();
  for (const line of scanIni(content)) {
    if (line.kind !== 'key' || line.key !== 'filter') continue;
    const name = line.value.split('[')[0]?.trim() ?? '';
    if (/^[\w-][\w.-]*$/.test(name)) names.add(name);
  }
  return [...names];
}
