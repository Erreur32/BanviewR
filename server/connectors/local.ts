import { execFile } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type BlocklistDirection, MANUAL_MAX } from '../../shared/blocklists.ts';
import { type ConfigDir, HOST_FILE, hostActionsBody, type MachineProfile, missingTools } from '../../shared/config.ts';
import { type JailStatus, jailName } from '../../shared/fail2ban.ts';
import { allowKey } from '../allowlist.ts';
import { AppError } from '../appError.ts';
import { logReader } from '../fail2banLog.ts';
import { formatRange, ipRange } from '../ipRange.ts';
import { isRead, refusal, sharedReader } from './clientBatch.ts';
import {
  checkConfigContent,
  configPath,
  isEditable,
  listConfigFiles,
  readConfigFile,
  snapshot,
  writableDirs,
  writeAtomic,
} from './configFiles.ts';
import type { Fail2banConnector } from './connector.ts';
import { fileList, runJailChecks } from './jailChecks.ts';
import {
  EXTRA_KEYS,
  followingIgnoreip,
  inheritedIgnoreip,
  jailExtraChanges,
  parseFilterTest,
  parseIgnoreList,
  parseJailExtras,
  parseLoglevel,
  readJailConfigs,
  writeIgnoreFallback,
  writeJailOverrides,
} from './jailConfig.ts';
import { JOURNAL_READER, journalFolder } from './journalReader.ts';
import { lastValue, readMachineFacts } from './machineFacts.ts';
import {
  detectFirewallTools,
  hostFileContent,
  listActions,
  readBanactions,
  shadowConfig,
  toolsRoot,
} from './machineProfile.ts';
import { readSiteChecks } from './siteChecks.ts';
import { activeBans, bansSince, recentBans } from './sqliteReader.ts';

const run = promisify(execFile);
const DEFAULT_CLIENT = 'fail2ban-client';
const TIMEOUT_MS = 10_000;
// Addresses per unbanip command: one process instead of thousands
const UNBAN_CHUNK = 500;
// A user regex can be slow on purpose: fail2ban-regex is killed past this
const REGEX_TIMEOUT_MS = 15_000;
// A jail fed by a blocklist can list tens of thousands of addresses
const MAX_OUTPUT = 16 * 1024 * 1024;
// A machine holding large sets (a dozen public lists) prints tens of megabytes from `ipset list`:
// past the limit the dump would be reported unreadable although ipset is there
const DUMP_MAX = 128 * 1024 * 1024;
const DUMP_TIMEOUT_MS = 30_000;

// At most `slots` tasks at once, the others wait their turn
function pool(slots: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>) => {
    if (running < slots) running++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      // A waiting task inherits the slot
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

// Each client is a Python process and the socket serves them one at a time
const limited = pool(5);
// fail2ban-regex runs up to REGEX_TIMEOUT_MS on a user's regex: kept apart, so filter tests can
// never take the slots that bans and pages need
const regexLimited = pool(2);

export function parseJailList(output: string) {
  const list = output.match(/Jail list:[ \t]*(.*)/)?.[1] ?? '';
  return list
    .split(',')
    .map((j) => j.trim())
    .filter(Boolean);
}

export function parseJailStatus(name: string, output: string): JailStatus {
  // [ \t], not \s: on an empty value \s would run on into the next line
  const text = (label: string) => output.match(new RegExp(`${label}:[ \\t]*(.*)`))?.[1]?.trim() ?? '';
  const count = (label: string) => Number.parseInt(text(label), 10) || 0;
  return {
    name,
    currentlyFailed: count('Currently failed'),
    totalFailed: count('Total failed'),
    currentlyBanned: count('Currently banned'),
    totalBanned: count('Total banned'),
    bannedIps: text('Banned IP list').split(/\s+/).filter(Boolean),
    fileList: text('File list'),
  };
}

// Read-only dumps. Missing tool or no permission (not root, no NET_ADMIN in Docker) gives null.
export async function dump(cmd: string, args: string[] = []) {
  try {
    return (await run(cmd, args, { timeout: DUMP_TIMEOUT_MS, maxBuffer: DUMP_MAX })).stdout;
  } catch {
    return null;
  }
}

// The last journal entries these terms select, as syslog lines fail2ban-regex reads. No journal
// here (a container without the machine's /var/log/journal, no python3-systemd) throws, saying so.
async function readJournal(terms: string[]) {
  const folder = journalFolder();
  if (folder === null)
    throw new AppError('UNAVAILABLE', "The machine's journal is not mounted here (/var/log/journal)");
  const args = ['-c', JOURNAL_READER, folder, '5000', ...terms];
  try {
    return (await run('python3', args, { timeout: DUMP_TIMEOUT_MS, maxBuffer: MAX_OUTPUT })).stdout;
  } catch (err) {
    const { code, stderr } = err as { code?: string; stderr?: string };
    if (code === 'ENOENT') throw new AppError('UNAVAILABLE', 'python3 is not available here');
    if (String(stderr).includes('ModuleNotFoundError'))
      throw new AppError('UNAVAILABLE', 'python3-systemd is not installed here');
    throw new AppError('UNAVAILABLE', 'The journal could not be read');
  }
}

async function readFirewall() {
  // Legacy tables exist only once their module is loaded: asking before would load it on the host
  const legacy = existsSync('/proc/net/ip_tables_names');
  const [ipt, ipt6, old, old6, ipset, nft] = await Promise.all([
    dump('iptables-save'),
    dump('ip6tables-save'),
    legacy ? dump('iptables-legacy-save') : null,
    legacy ? dump('ip6tables-legacy-save') : null,
    dump('ipset', ['list', '-o', 'save']),
    dump('nft', ['-j', 'list', 'ruleset']),
  ]);
  const join = (texts: (string | null)[]) => {
    const read = texts.filter((t) => t !== null);
    return read.length ? read.join('\n') : null;
  };
  // Module not loaded: no legacy rule can exist
  return { iptables: join([ipt, ipt6, old, old6]), ipset, nft, legacy: legacy ? join([old, old6]) : '' };
}

// Firewall changes: the error text of ipset and iptables says what went wrong, without paths
function firewall(cmd: string, args: string[], input?: string) {
  const task = run(cmd, args, { timeout: 60_000, maxBuffer: MAX_OUTPUT });
  if (input !== undefined) task.child.stdin?.end(input);
  return task;
}
const stderrOf = (err: unknown) => String((err as { stderr?: string }).stderr ?? '');
function failed(cmd: string, args: string[], err: unknown) {
  const detail = stderrOf(err).trim().split('\n')[0]?.slice(0, 200);
  return new AppError('UNAVAILABLE', `${cmd} ${args[0]} failed${detail ? `: ${detail}` : ''}`);
}
async function change(cmd: string, args: string[], input?: string) {
  try {
    await firewall(cmd, args, input);
  } catch (err) {
    throw failed(cmd, args, err);
  }
}
const attempt = (cmd: string, args: string[]) =>
  change(cmd, args).then(
    () => true,
    () => false,
  );

// What ipset and iptables say when the set, rule or chain to remove is not there (an IPv6 table
// missing from the kernel says "does not exist" too)
const GONE = /does not exist|doesn't exist|Bad rule|No chain\/target\/match/;
export const alreadyGone = (stderr: string) => GONE.test(stderr);

// A removal: false when there was nothing to remove, a real failure throws. Swallowing those
// left a list off in the database still blocking in the firewall.
const remove = (cmd: string, args: string[]) =>
  firewall(cmd, args).then(
    () => true,
    (err) => {
      // Tool not installed: nothing of it can be in force
      if ((err as { code?: string }).code === 'ENOENT' || alreadyGone(stderrOf(err))) return false;
      throw failed(cmd, args, err);
    },
  );
// One ipset per family: set for IPv4, set-6 for IPv6, each with its own rules
const FAMILIES = [
  { suffix: '', family: 'inet', tables: 'iptables', label: 'IPv4' },
  { suffix: '-6', family: 'inet6', tables: 'ip6tables', label: 'IPv6' },
] as const;
type Family = (typeof FAMILIES)[number];
const familyOf = (entry: string): Family => (entry.includes(':') ? FAMILIES[1] : FAMILIES[0]);
const byFamily = (entries: string[]) => FAMILIES.map((f) => ({ f, mine: entries.filter((e) => familyOf(e) === f) }));

// Where a list blocks. Published container ports and containers' own traffic go through FORWARD,
// where Docker leaves DOCKER-USER to the admin: INPUT and OUTPUT alone would miss them. Outbound
// is refused rather than dropped, so a program trying to reach a listed address fails at once.
const RULES = [
  { chain: 'INPUT', match: 'src', target: 'DROP', direction: 'in' },
  { chain: 'DOCKER-USER', match: 'src', target: 'DROP', direction: 'in' },
  { chain: 'OUTPUT', match: 'dst', target: 'REJECT', direction: 'out' },
  { chain: 'DOCKER-USER', match: 'dst', target: 'REJECT', direction: 'out' },
] as const;
const ruleArgs = (set: string, r: (typeof RULES)[number]) => [
  r.chain,
  '-m',
  'set',
  '--match-set',
  set,
  r.match,
  '-j',
  r.target,
];

// First in each chain, ahead of the accept rules: the private ranges were left out of the list.
// Rules of the other direction go, so a change of direction leaves nothing behind.
async function applyRules(f: Family, set: string, direction: BlocklistDirection | null) {
  const docker = await attempt(f.tables, ['-n', '-L', 'DOCKER-USER']);
  let added = 0;
  for (const r of RULES) {
    if (r.chain === 'DOCKER-USER' && !docker) continue;
    const args = ruleArgs(set, r);
    const wanted = direction !== null && (direction === 'both' || direction === r.direction);
    if (wanted) {
      if (!(await attempt(f.tables, ['-C', ...args]))) {
        await change(f.tables, ['-I', ...args]);
        added++;
      }
    } else {
      while (await remove(f.tables, ['-D', ...args])) {
        // a rule added twice goes too
      }
    }
  }
  return added;
}

// maxelem only caps the set, memory grows with the entries: every set takes a full manual list,
// since entries added later cannot go past the room the set was made with
export const createSet = (f: Family, name: string, size: number) => [
  'create',
  name,
  'hash:net',
  'family',
  f.family,
  'maxelem',
  String(Math.max(MANUAL_MAX, size)),
];

// Entries are checked addresses and networks, one per line: nothing else reaches ipset restore
const restoreLines = (verb: 'add' | 'del', set: string, entries: string[]) =>
  entries.map((e) => `${verb} ${set} ${e}\n`).join('');

async function dropFamily(f: Family, set: string) {
  const name = `${set}${f.suffix}`;
  await applyRules(f, name, null);
  for (const n of [name, `${name}-new`]) await remove('ipset', ['destroy', n]);
}

// Swapped in whole: the old content stays in force until the new one is ready. IPv4 first; an IPv6
// part that fails (no ip6tables, IPv6 off in the kernel) leaves the IPv4 one in force and says why.
async function loadBlocklist(set: string, entries: string[], direction: BlocklistDirection) {
  let ipv6Error: string | null = null;
  for (const { f, mine } of byFamily(entries)) {
    try {
      if (mine.length === 0) {
        await dropFamily(f, set);
        continue;
      }
      const name = `${set}${f.suffix}`;
      const next = `${name}-new`;
      await attempt('ipset', ['destroy', next]);
      // Exists already when refreshing: swap below brings the new size along
      await attempt('ipset', createSet(f, name, mine.length));
      await change('ipset', createSet(f, next, mine.length));
      await change('ipset', ['restore'], restoreLines('add', next, mine));
      await change('ipset', ['swap', next, name]);
      await attempt('ipset', ['destroy', next]);
      await applyRules(f, name, direction);
    } catch (err) {
      if (f.suffix === '') throw err;
      ipv6Error = `IPv6 part not loaded: ${err instanceof Error ? err.message : 'error'}`;
    }
  }
  return { ipv6Error };
}

async function addToBlocklist(set: string, entries: string[], direction: BlocklistDirection) {
  for (const { f, mine } of byFamily(entries)) {
    if (mine.length === 0) continue;
    const name = `${set}${f.suffix}`;
    // Fails when the set exists already, as after a load: what matters is that it exists
    await attempt('ipset', createSet(f, name, 0));
    await change('ipset', ['restore', '-exist'], restoreLines('add', name, mine));
    await applyRules(f, name, direction);
  }
}

async function removeFromBlocklist(set: string, entries: string[]) {
  for (const { f, mine } of byFamily(entries)) {
    const name = `${set}${f.suffix}`;
    // A list turned off has no set: nothing to remove
    if (mine.length === 0 || !(await attempt('ipset', ['list', '-n', name]))) continue;
    await change('ipset', ['restore', '-exist'], restoreLines('del', name, mine));
  }
}

// Only the families the list has a set for
async function setBlocklistDirection(set: string, direction: BlocklistDirection) {
  let families = 0;
  let restored = 0;
  for (const f of FAMILIES) {
    const name = `${set}${f.suffix}`;
    if (!(await attempt('ipset', ['list', '-n', name]))) continue;
    families++;
    restored += await applyRules(f, name, direction);
  }
  return { families, restored };
}

async function blocklistsHolding(sets: string[], ip: string) {
  const range = ipRange(ip);
  if (!range) return [];
  const address = formatRange(range);
  const suffix = range.version === 6 ? '-6' : '';
  const held = await Promise.all(sets.map((set) => attempt('ipset', ['test', `${set}${suffix}`, address])));
  return sets.filter((_, i) => held[i]);
}

async function dropBlocklist(set: string) {
  for (const f of FAMILIES) await dropFamily(f, set);
}

// The ERROR lines of fail2ban's output, without their timestamps, for the person who changed the file
const errorLines = (text: string) =>
  text
    .split('\n')
    .filter((l) => /ERROR|Error|error/.test(l))
    .map((l) => l.replace(/^.*?ERROR\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 5)
    .join(' / ')
    .slice(0, 500) || 'test failed';

// fail2ban's client could not read the config: says why, and what to mount when it is a log file
// the container does not see (the client checks every jail's logpath exists)
function configFailure(text: string) {
  if (!/Failed during configuration|test configuration failed/.test(text)) return;
  const hint = text.includes('Have not found any log file')
    ? " (fail2ban checks that every jail's log exists: in Docker, BanviewR's or its agent's container must see them, mount their folders read-only at the same path; see the README)"
    : '';
  throw new AppError('VALIDATION', `fail2ban refused the config: ${errorLines(text)}${hint}`);
}

// The files written so far back as they were, last first: set aside ones renamed back, new ones removed
async function putBack(done: { file: string; content: string | null; before: string | null; aside: string }[]) {
  for (const { file, content, before, aside } of done.reverse()) {
    if (content === null) await rename(aside, file);
    else if (before === null) await rm(file, { force: true });
    else await writeAtomic(file, before);
  }
}

// The jail of a `set` command, checked here too, whoever calls: some names are fail2ban's own settings
function settable(name: string) {
  if (!jailName.safeParse(name).success) throw new AppError('VALIDATION', 'Invalid jail name');
  return name;
}

// Talks to a fail2ban on this machine through its own client, its instance socket and its database
export function localConnector(
  // mode embedded: this fail2ban runs here, its firewall programs are this container's own
  host: { socketPath: string; dbPath: string; confPath: string; mode?: string },
  client = DEFAULT_CLIENT,
  regexTool = 'fail2ban-regex',
): Fail2banConnector {
  const exec = (args: string[]) =>
    limited(() => run(client, ['-s', host.socketPath, ...args], { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT }));

  // The client's error text stays out of the response, it can hold server paths
  async function runClient(args: string[]) {
    try {
      return await exec(args);
    } catch (err) {
      const { stdout, stderr } = err as { stdout?: string; stderr?: string };
      // Printed on stdout, the exit code is the generic 255
      const refused = refusal(String(stdout));
      if (refused.code !== 'NOT_FOUND') configFailure(`${stdout}\n${stderr}`);
      throw refused;
    }
  }
  const single = async (args: string[]) => (await runClient(args)).stdout.trim();
  // Another client (F2B_CLIENT) may reach a fail2ban whose socket is not here: always asked itself
  const read = client === DEFAULT_CLIENT ? sharedReader(host.socketPath, single) : single;
  const command = (args: string[]) => (isRead(args) ? read(args) : single(args));

  // Commands that make the client read the jail files (reload, start). It can fail there and still
  // exit 0, saying so on stderr: then nothing was reloaded.
  async function configCommand(args: string[]) {
    const { stdout, stderr } = await runClient(['-c', host.confPath, ...args]);
    configFailure(`${stdout}\n${stderr}`);
    return stdout.trim();
  }

  const jail = async (name: string) => parseJailStatus(name, await command(['status', name]));
  // "The jail sshd has the following actions:" then one comma-separated line
  const jailActions = async (name: string) =>
    (await command(['get', name, 'actions']))
      .split('\n')
      .slice(1)
      .join(',')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

  // fail2ban-regex on some lines; its report, also when it ends in error
  // print: every matched and missed line in the report, for the filter tester
  async function runRegex(filter: string, lines: string, print = true) {
    const dir = await mkdtemp(join(tmpdir(), 'bvr-regex-'));
    try {
      const log = join(dir, 'lines.log');
      // fail2ban-regex skips a last line without its newline: pasted text often ends that way
      await writeFile(log, lines.endsWith('\n') ? lines : `${lines}\n`);
      // -- ends the options: a regex starting with - stays a regex
      const shown = print ? ['--print-all-matched', '--print-all-missed'] : [];
      const args = [...shown, '-c', host.confPath, '--', log, filter];
      const { stdout } = await regexLimited(() =>
        run(regexTool, args, { timeout: REGEX_TIMEOUT_MS, maxBuffer: MAX_OUTPUT }),
      ).catch((err: { stdout?: string; killed?: boolean }) => {
        if (err.killed) throw new AppError('UNAVAILABLE', 'fail2ban-regex took too long');
        return { stdout: err.stdout ?? '' };
      });
      return stdout;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // fail2ban's own test, which answers 0 even when it fails: its text says. It does not compile the
  // regexes, fail2ban-regex does that for a changed filter.
  async function checkConfig(filter: string | null, confDir = host.confPath) {
    const { stdout, stderr } = await limited(() =>
      run(client, ['-c', confDir, '-t'], { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT }),
    ).catch((err: { stdout?: string; stderr?: string }) => ({ stdout: err.stdout ?? '', stderr: err.stderr ?? '' }));
    const text = `${stdout}\n${stderr}`;
    configFailure(text);
    if (!text.includes('configuration test is successful')) {
      throw new AppError('VALIDATION', `fail2ban refused the config: ${errorLines(text)}`);
    }
    if (filter) {
      const report = parseFilterTest(filter, await runRegex(filter, ''));
      if (report.error) throw new AppError('VALIDATION', `The filter does not load: ${report.error}`);
    }
  }

  async function jailSettings(name: string) {
    // Asked together: one process for all of them
    const [[bantime, findtime, maxretry, ignored], [increment, factor, maxtime, usedns]] = await Promise.all([
      Promise.all(['bantime', 'findtime', 'maxretry', 'ignoreip'].map((key) => command(['get', name, key]))),
      // An older fail2ban does not know them: left out, the page then hides them
      Promise.all(EXTRA_KEYS.map((key) => command(['get', name, key]).catch(() => undefined))),
    ]);
    return {
      bantime: Number(bantime),
      findtime: Number(findtime),
      maxretry: Number(maxretry),
      ignoreip: parseIgnoreList(ignored ?? ''),
      ...parseJailExtras({ increment, factor, maxtime, usedns }),
    };
  }

  // jail.d (or fail2ban.d), or the folder that would hold it, writable by this process (a :ro mount is not)
  async function configWritable(folder = 'jail.d') {
    for (const dir of [join(host.confPath, folder), host.confPath]) {
      try {
        await access(dir, constants.W_OK);
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false;
      }
    }
    return false;
  }

  // What may be written, before anything is: names, folder mounted read-write, content the editor allows
  async function checkWrite(dir: ConfigDir, files: { name: string; content: string | null }[], own: boolean) {
    if (files.length === 0) throw new AppError('VALIDATION', 'No file to write');
    if (new Set(files.map((f) => f.name)).size !== files.length) throw new AppError('VALIDATION', 'Same file twice');
    if (files.some(({ name }) => !isEditable(dir, name))) {
      throw new AppError('FORBIDDEN', 'Only .local files in jail.d and filter.d');
    }
    const folder = dir as 'jail.d' | 'filter.d';
    if (!(await writableDirs(host.confPath)).includes(folder)) {
      throw new AppError('FORBIDDEN', `${dir} is not writable: mount it read-write`);
    }
    if (!own) for (const { content } of files) if (content !== null) checkConfigContent(folder, content);
    return folder;
  }

  // Files of jail.d or filter.d written together (content null: set aside), then one config test and
  // one reload. Anything wrong, a jail lost on reload included, puts every old file back.
  // own: BanviewR's machine file, written by setHostActions (banaction is refused from the editor)
  async function writeConfigFiles(dir: ConfigDir, files: { name: string; content: string | null }[], own = false) {
    const folder = await checkWrite(dir, files, own);
    const planned = [];
    for (const { name, content } of files) {
      const file = configPath(host.confPath, dir, name);
      const before = await snapshot(file);
      if (content === null && before === null) throw new AppError('NOT_FOUND', `${name}: file not found`);
      // Set aside rather than deleted: fail2ban reads only .conf and .local, the copy stays on disk
      planned.push({ file, content, before, aside: `${file}.removed-${Date.now()}` });
    }
    const running = parseJailList(await command(['status']));
    const done: typeof planned = [];
    let reloaded = false;
    try {
      for (const step of planned) {
        if (step.content === null) await rename(step.file, step.aside);
        else await writeAtomic(step.file, step.content);
        done.push(step);
      }
      // A removed filter is not loaded: fail2ban's test says if a jail still needs it. Each written
      // filter is compiled too
      const filters = folder === 'filter.d' ? files.filter((f) => f.content !== null) : [];
      if (filters.length === 0) await checkConfig(null);
      for (const f of filters) await checkConfig(f.name.replace(/\.local$/, ''));
      reloaded = true;
      await configCommand(['reload']);
      await checkNoJailLost(running);
    } catch (err) {
      await putBack(done);
      // Only if fail2ban read the new files: otherwise it still runs the old ones
      if (reloaded) await configCommand(['reload']).catch(() => {});
      throw err;
    }
  }

  // A filter that does not compile makes fail2ban drop its jail on reload, without an error
  async function checkNoJailLost(running: string[]) {
    const wanted = new Set(
      readJailConfigs(host.confPath)
        .filter((c) => c.enabled)
        .map((c) => c.name),
    );
    const now = parseJailList(await command(['status']));
    const lost = running.filter((j) => wanted.has(j) && !now.includes(j));
    if (lost.length) throw new AppError('VALIDATION', `fail2ban dropped ${lost.join(', ')} on reload`);
  }

  return {
    async status() {
      try {
        const { stdout } = await exec(['version']);
        return { reachable: true, version: stdout.trim(), error: null };
      } catch (err) {
        // No socket is the cause to tell, even where fail2ban-client is missing too
        if (!existsSync(host.socketPath)) return { reachable: false, version: null, error: 'NO_SOCKET' };
        const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
        return { reachable: false, version: null, error: missing ? 'CLIENT_MISSING' : 'UNREACHABLE' };
      }
    },
    jail,
    jailConfigs: async () => readJailConfigs(host.confPath),
    listJails: async () => Promise.all(parseJailList(await command(['status'])).map(jail)),
    ...logReader(async () => lastValue(await command(['get', 'logtarget']))),
    async jailChecks() {
      // Read once for every jail
      const configs = readJailConfigs(host.confPath);
      return runJailChecks(
        {
          command,
          confPath: host.confPath,
          filterOf: (name) => configs.find((c) => c.name === name)?.filter ?? undefined,
          regex: (filter, lines) => runRegex(filter, lines, false),
          journal: readJournal,
        },
        parseJailList(await command(['status'])),
      );
    },
    async siteChecks() {
      const jails = parseJailList(await command(['status']));
      const statuses = await Promise.all(jails.map((name) => command(['status', name])));
      return readSiteChecks([...new Set(statuses.flatMap(fileList))]);
    },
    machineFacts: async () => readMachineFacts(command, parseJailList(await command(['status'])), host.dbPath),
    async ban(name, target) {
      await command(['set', settable(name), 'banip', target]);
    },
    async unban(name, target) {
      await command(['set', settable(name), 'unbanip', target]);
    },
    async unbanMany(name, targets) {
      for (let i = 0; i < targets.length; i += UNBAN_CHUNK) {
        await command(['set', settable(name), 'unbanip', ...targets.slice(i, i + UNBAN_CHUNK)]);
      }
    },
    jailSettings,
    configWritable: () => configWritable(),
    loglevel: async () => parseLoglevel(await command(['get', 'loglevel'])),
    async setLoglevel(level) {
      await command(['set', 'loglevel', level]);
      if (!(await configWritable('fail2ban.d'))) return { persisted: false };
      writeJailOverrides(host.confPath, 'Definition', { loglevel: level }, 'fail2ban.d');
      return { persisted: true };
    },
    async testFilter(name, lines, failregex) {
      const filter = failregex ?? readJailConfigs(host.confPath).find((c) => c.name === name)?.filter;
      if (!filter) throw new AppError('NOT_FOUND', 'This jail has no filter in its config');
      return parseFilterTest(filter, await runRegex(filter, lines));
    },
    configFiles: () => listConfigFiles(host.confPath),
    readConfigFile: (dir, name) => readConfigFile(host.confPath, dir, name),
    writeConfigFile: (dir, name, content) => writeConfigFiles(dir, [{ name, content }]),
    writeConfigFiles: (dir, files) => writeConfigFiles(dir, files),
    async machineProfile(): Promise<MachineProfile> {
      const running = parseJailList(await command(['status']));
      const [tools, actions, jails] = await Promise.all([
        detectFirewallTools(toolsRoot(host.mode === 'embedded')),
        listActions(host.confPath),
        Promise.all(running.map(async (name) => ({ jail: name, actions: await jailActions(name).catch(() => []) }))),
      ]);
      return { tools, actions, jails, ...readBanactions(host.confPath) };
    },
    // fail2ban's config test on a copy of the folder holding this file: says whether this machine
    // would take it, without writing anything
    async dryRunConfig(dir, name, content) {
      if (!isEditable(dir, name) || name === HOST_FILE)
        throw new AppError('FORBIDDEN', 'Only .local files of the library');
      checkConfigContent(dir, content);
      const shadow = await shadowConfig(host.confPath, dir, name, content);
      try {
        await checkConfig(null, shadow.path);
      } finally {
        await shadow.drop();
      }
    },
    async setHostActions(actions) {
      // These names go into fail2ban's root commands: plain action.d names only, whoever calls
      const { banaction, banactionAllports } = hostActionsBody.parse(actions);
      const [known, tools] = await Promise.all([
        listActions(host.confPath).then((names) => new Set(names)),
        detectFirewallTools(toolsRoot(host.mode === 'embedded')),
      ]);
      for (const action of [banaction, banactionAllports]) {
        if (!action) continue;
        if (!known.has(action)) throw new AppError('VALIDATION', `No action.d/${action}.conf on this machine`);
        const missing = missingTools(action, tools);
        if (missing.length) {
          throw new AppError('VALIDATION', `${action} needs ${missing.join(', ')}, not installed on this machine`);
        }
      }
      const content = banaction || banactionAllports ? hostFileContent(banaction, banactionAllports) : null;
      if (content === null && !existsSync(configPath(host.confPath, 'jail.d', HOST_FILE))) return;
      await writeConfigFiles('jail.d', [{ name: HOST_FILE, content }], true);
    },
    async setJailSettings(name, change) {
      settable(name);
      const writable = await configWritable();
      // What the config gives the jail: %(known/ignoreip)s keeps it, BanviewR cannot take any of it out
      const inherited = new Set(writable ? inheritedIgnoreip(host.confPath, name).map(allowKey) : []);
      const fromConfig = (change.ignoreipRemove ?? []).filter((ip) => inherited.has(allowKey(ip)));
      if (fromConfig.length) {
        throw new AppError(
          'FROM_CONFIG',
          `${fromConfig.join(', ')} comes from fail2ban's config (jail.local, jail.conf or jail.d), not from BanviewR: take it out there`,
        );
      }
      const changed: Record<string, string | null> = {};
      for (const key of ['bantime', 'findtime', 'maxretry'] as const) {
        const value = change[key];
        if (value === undefined) continue;
        await command(['set', name, key, String(value)]);
        changed[key] = String(value);
      }
      // Distinct keys: no order between them
      const extras = jailExtraChanges(change);
      await Promise.all(extras.map(([key, value]) => command(['set', name, key, value])));
      for (const [key, value] of extras) changed[key] = value;
      for (const ip of change.ignoreipAdd ?? []) await command(['set', name, 'addignoreip', ip]);
      if (change.ignoreipRemove?.length) {
        // fail2ban errors on an address it does not hold
        const current = (await jailSettings(name)).ignoreip;
        for (const ip of change.ignoreipRemove.filter((r) => current.includes(r))) {
          await command(['set', name, 'delignoreip', ip]);
        }
      }
      if (!writable) return { persisted: false };
      if (change.ignoreipAdd?.length || change.ignoreipRemove?.length) {
        // Only what BanviewR added: a jail written whole by an older version follows jail.local again
        const added = (await jailSettings(name)).ignoreip.filter((ip) => !inherited.has(allowKey(ip)));
        changed.ignoreip = followingIgnoreip(added);
        if (added.length) writeIgnoreFallback(host.confPath);
      }
      writeJailOverrides(host.confPath, name, changed);
      return { persisted: true };
    },
    async jailAction(name, action) {
      // These read the jail files on the client side: from the instance's folder, not /etc/fail2ban
      // (an embedded instance has its own)
      if (action !== 'start') {
        await configCommand([action, name]);
        return;
      }
      // A stopped jail is gone from the server: `start <jail>` and `reload <jail>` both
      // answer "does not exist", only a full reload brings it back from the config
      await configCommand(['reload']);
      await jail(name);
    },
    activeBans: async (jails) => activeBans(host.dbPath, jails),
    recentBans: async (limit) => recentBans(host.dbPath, limit),
    bansSince: async (since, limit, offset) => bansSince(host.dbPath, since, limit, offset),
    jailActions,
    async actionProperty(name, action, property) {
      try {
        return await command(['get', name, 'action', action, property]);
      } catch {
        return null;
      }
    },
    firewall: readFirewall,
    loadBlocklist,
    dropBlocklist,
    addToBlocklist,
    removeFromBlocklist,
    setBlocklistDirection,
    blocklistsHolding,
    // The firewall is this machine's own
    assertBlocklists: () => {},
  };
}
