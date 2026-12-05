import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import type { JailStatus } from '../../shared/fail2ban.ts';
import { AppError } from '../errors.ts';
import type { Fail2banConnector } from './connector.ts';
import { readJailConfigs } from './jailConfig.ts';
import { activeBans, bansSince, recentBans } from './sqliteReader.ts';

const run = promisify(execFile);
const TIMEOUT_MS = 10_000;
// A jail fed by a blocklist can list tens of thousands of addresses
const MAX_OUTPUT = 16 * 1024 * 1024;

// Each client is a Python process and the socket serves them one at a time
const MAX_CLIENTS = 5;
let clients = 0;
const waiting: (() => void)[] = [];

async function limited<T>(task: () => Promise<T>) {
  if (clients < MAX_CLIENTS) clients++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await task();
  } finally {
    // A waiting task inherits the slot
    const next = waiting.shift();
    if (next) next();
    else clients--;
  }
}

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
    return (await run(cmd, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT })).stdout;
  } catch {
    return null;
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
  const tables = [ipt, ipt6, old, old6].filter((t) => t !== null);
  return { iptables: tables.length ? tables.join('\n') : null, ipset, nft };
}

// Firewall changes: the error text of ipset and iptables says what went wrong, without paths
async function change(cmd: string, args: string[], input?: string) {
  const task = run(cmd, args, { timeout: 60_000, maxBuffer: MAX_OUTPUT });
  if (input !== undefined) task.child.stdin?.end(input);
  try {
    await task;
  } catch (err) {
    const detail = String((err as { stderr?: string }).stderr ?? '')
      .trim()
      .split('\n')[0]
      ?.slice(0, 200);
    throw new AppError('UNAVAILABLE', `${cmd} ${args[0]} failed${detail ? `: ${detail}` : ''}`);
  }
}
const attempt = (cmd: string, args: string[]) =>
  change(cmd, args).then(
    () => true,
    () => false,
  );
const dropRule = (set: string) => ['INPUT', '-m', 'set', '--match-set', set, 'src', '-j', 'DROP'];

async function loadBlocklist(set: string, entries: string[]) {
  const next = `${set}-new`;
  const create = (name: string) => [
    'create',
    name,
    'hash:net',
    'family',
    'inet',
    'maxelem',
    String(Math.max(65536, entries.length)),
  ];
  await attempt('ipset', ['destroy', next]);
  // Exists already when refreshing: swap below brings the new size along
  await attempt('ipset', create(set));
  await change('ipset', create(next));
  await change('ipset', ['restore'], entries.map((e) => `add ${next} ${e}\n`).join(''));
  await change('ipset', ['swap', next, set]);
  await attempt('ipset', ['destroy', next]);
  await ensureDropRule(set);
}

// First in INPUT: ahead of the accept rules, the private ranges were left out of the list
async function ensureDropRule(set: string) {
  if (!(await attempt('iptables', ['-C', ...dropRule(set)]))) await change('iptables', ['-I', ...dropRule(set)]);
}

// Entries are checked IPv4 addresses and networks, one per line: nothing else reaches ipset restore
const restoreLines = (verb: 'add' | 'del', set: string, entries: string[]) =>
  entries.map((e) => `${verb} ${set} ${e}\n`).join('');

async function addToBlocklist(set: string, entries: string[]) {
  // Fails when the set exists already, as after a load: what matters is that it exists
  await attempt('ipset', ['create', set, 'hash:net', 'family', 'inet', 'maxelem', '65536']);
  await change('ipset', ['restore', '-exist'], restoreLines('add', set, entries));
  await ensureDropRule(set);
}

async function removeFromBlocklist(set: string, entries: string[]) {
  // A list turned off has no set: nothing to remove
  if (!(await attempt('ipset', ['list', '-n', set]))) return;
  await change('ipset', ['restore', '-exist'], restoreLines('del', set, entries));
}

async function blocklistsHolding(sets: string[], ip: string) {
  const held = await Promise.all(sets.map((set) => attempt('ipset', ['test', set, ip])));
  return sets.filter((_, i) => held[i]);
}

async function dropBlocklist(set: string) {
  while (await attempt('iptables', ['-D', ...dropRule(set)])) {
    // a rule added twice by hand goes too
  }
  for (const name of [set, `${set}-new`]) await attempt('ipset', ['destroy', name]);
}

// Talks to a fail2ban on this machine through its own client, its instance socket and its database
export function localConnector(
  host: { socketPath: string; dbPath: string; confPath: string },
  client = 'fail2ban-client',
): Fail2banConnector {
  const exec = (args: string[]) =>
    limited(() => run(client, ['-s', host.socketPath, ...args], { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT }));

  // The client's error text stays out of the response, it can hold server paths
  async function command(args: string[]) {
    try {
      const { stdout } = await exec(args);
      return stdout.trim();
    } catch (err) {
      // Printed on stdout, the exit code is the generic 255
      if (String((err as { stdout?: string }).stdout).includes('does not exist')) {
        throw new AppError('NOT_FOUND', 'Jail not found');
      }
      throw new AppError('UNAVAILABLE', 'fail2ban did not answer');
    }
  }

  const jail = async (name: string) => parseJailStatus(name, await command(['status', name]));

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
    ban: async (name, target) => void (await command(['set', name, 'banip', target])),
    unban: async (name, target) => void (await command(['set', name, 'unbanip', target])),
    async jailAction(name, action) {
      // These read the jail files on the client side: from the instance's folder, not /etc/fail2ban
      // (an embedded instance has its own)
      const withConf = (args: string[]) => command(['-c', host.confPath, ...args]);
      if (action !== 'start') {
        await withConf([action, name]);
        return;
      }
      // A stopped jail is gone from the server: `start <jail>` and `reload <jail>` both
      // answer "does not exist", only a full reload brings it back from the config
      await withConf(['reload']);
      await jail(name);
    },
    activeBans: async () => activeBans(host.dbPath),
    recentBans: async (limit) => recentBans(host.dbPath, limit),
    bansSince: async (since, limit, offset) => bansSince(host.dbPath, since, limit, offset),
    // "The jail sshd has the following actions:" then one comma-separated line
    jailActions: async (name) =>
      (await command(['get', name, 'actions']))
        .split('\n')
        .slice(1)
        .join(',')
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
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
    blocklistsHolding,
  };
}
