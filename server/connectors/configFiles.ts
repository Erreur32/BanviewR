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
import { AppError } from '../errors.ts';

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

export async function readConfigFile(confDir: string, dir: ConfigDir, name: string) {
  const file = configPath(confDir, dir, name);
  const size = await regularSize(file);
  if (size === null) throw new AppError('NOT_FOUND', 'File not found');
  if (size > CONFIG_FILE_MAX) throw new AppError('VALIDATION', 'File too large to show');
  return readFile(file, 'utf8');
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
const INCLUDE_FILES = /^[\w.-]+\.(conf|local)(\s+[\w.-]+\.(conf|local))*$/;
const FILTER_SECTIONS = new Set(['includes', 'definition', 'init']);

type Line = { n: number; section: string; key: string | null; value: string };

// The lines of an ini file as fail2ban's parser (Python's configparser) reads them: a line is the
// rest of a value only when indented deeper than the key it follows; otherwise, indented or not,
// it is a new key or a section. Comments and blank lines leave the value open.
function iniLines(content: string) {
  const lines: Line[] = [];
  let section = '';
  let keyIndent: number | null = null;
  content.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    const text = line.trim();
    if (!text || text.startsWith('#') || text.startsWith(';')) return;
    const indent = line.length - line.trimStart().length;
    if (keyIndent !== null && indent > keyIndent) {
      lines.push({ n: i + 1, section, key: null, value: text });
      return;
    }
    const header = /^\[([^\]]*)\]/.exec(text);
    if (header) {
      section = (header[1] ?? '').trim().toLowerCase();
      keyIndent = null;
      return;
    }
    const pair = /^([^=:]+?)\s*[=:]\s*(.*)$/.exec(text);
    keyIndent = indent;
    lines.push({
      n: i + 1,
      section,
      key: pair ? (pair[1] ?? '').toLowerCase() : '',
      value: pair ? (pair[2] ?? '') : text,
    });
  });
  return lines;
}

// Refuses a file the editor must not write, saying which line and why
export function checkConfigContent(dir: EditableDir, content: string) {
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
    } else if (!FILTER_SECTIONS.has(line.section)) {
      problems.push(`line ${line.n}: unknown section [${line.section}]`);
    } else if (line.section === 'includes' && !INCLUDE_FILES.test(line.value.trim())) {
      problems.push(`line ${line.n}: includes take file names of filter.d only`);
    }
  }
  if (problems.length) throw new AppError('VALIDATION', `Not saved: ${problems.slice(0, 5).join('; ')}`);
}
