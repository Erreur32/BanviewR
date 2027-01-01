// Dev only: one machine with a made-up fail2ban, for the test server (scripts/dev-demo.ts). Every method
// of the connector answers, so each page and button has something to show: bans, log and firewall live in
// memory, the config is real files in a scratch folder read by BanviewR's own code.

import { randomInt } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../server/appError.ts';
import {
  checkConfigContent,
  configPath,
  listConfigFiles,
  readConfigFile,
  writeAtomic,
} from '../server/connectors/configFiles.ts';
import type { Fail2banConnector } from '../server/connectors/connector.ts';
import { readJailConfigs } from '../server/connectors/jailConfig.ts';
import type { RawBan } from '../server/connectors/sqliteReader.ts';
import { countAttempts, searchLog } from '../server/fail2banLog.ts';
import type { HostActions } from '../shared/config.ts';
import type { BanRow, JailSettings, Loglevel } from '../shared/fail2ban.ts';
import type { JailChecks } from '../shared/jailChecks.ts';
import type { LogEvent, LogLine } from '../shared/logs.ts';
import { type SiteCheck, siteState } from '../shared/siteChecks.ts';

// What bans on it. fault: its firewall no longer matches fail2ban, for the audit's messages
export type Firewall = 'iptables' | 'ipset' | 'nftables';
export type FakeOptions = {
  jails: string[];
  ignoreip: string[];
  past: RawBan[];
  firewall: Firewall;
  fault?: boolean;
};
export type FakeFail2ban = { connector: Fail2banConnector; sets: () => string[] };

const LOG_DAYS = 3;
const LIVE_MS = 30_000;
const now = () => Math.floor(Date.now() / 1000);
const isWeb = (jail: string) => /nginx|npm|apache|custom/.test(jail);
const runs = (b: RawBan) => b.bantime < 0 || b.timeofban + b.bantime > now();
const toRow = ({ ip, jail, timeofban, bantime, failures }: RawBan): BanRow => ({
  ip,
  jail,
  bantime,
  failures,
  bannedAt: new Date(timeofban * 1000).toISOString(),
});

function logLine(at: number, event: LogEvent, jail: string, ip: string): LogLine {
  const text = { found: 'Found', ban: 'Ban', unban: 'Unban', restore: 'Restore Ban', ignore: 'Ignore', already: '' };
  return {
    time: at * 1000,
    logger: event === 'found' ? 'fail2ban.filter' : 'fail2ban.actions',
    level: event === 'found' ? 'INFO' : 'NOTICE',
    message: `[${jail}] ${text[event]} ${ip}`.replace('  ', ' '),
    jail,
    ip,
    event,
  };
}

// What fail2ban would have logged for the latest bans: the failures, the ban, its end
function logOf(bans: RawBan[]): LogLine[] {
  const from = now() - LOG_DAYS * 86_400;
  return bans
    .filter((b) => b.timeofban > from)
    .flatMap(({ jail, ip, timeofban, bantime, failures }) => {
      const tries = Math.min(Math.max(failures, 1), 5);
      return [
        ...Array.from({ length: tries }, (_, i) => logLine(timeofban - (tries - i) * 20, 'found', jail, ip)),
        logLine(timeofban, 'ban', jail, ip),
        ...(bantime > 0 ? [logLine(timeofban + bantime, 'unban', jail, ip)] : []),
      ];
    })
    .filter((l) => l.time <= Date.now())
    .sort((a, b) => a.time - b.time);
}

const logpathOf = (jail: string) => (isWeb(jail) ? '/var/log/nginx/access.log' : '/var/log/auth.log');
const jailSection = (jail: string, enabled = true) =>
  `[${jail}]\nenabled = ${enabled}\nfilter = ${jail}\nport = ${isWeb(jail) ? 'http,https' : 'ssh'}\nlogpath = ${logpathOf(jail)}\nmaxretry = 5\nfindtime = 600\nbantime = 3600\n`;

// The first two jails in jail.local, the others in a file each, and one jail left off
function writeConfig(jails: string[], ignoreip: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'bvr-fake-f2b-'));
  for (const sub of ['jail.d', 'filter.d', 'action.d']) mkdirSync(join(dir, sub));
  const put = (name: string, content: string) => writeFileSync(join(dir, name), content);
  put('jail.conf', '[DEFAULT]\nbantime = 10m\nfindtime = 10m\nmaxretry = 5\nbackend = auto\n');
  put(
    'jail.local',
    `[DEFAULT]\nignoreip = ${ignoreip.join(' ')}\n\n${jails
      .slice(0, 2)
      .map((j) => jailSection(j))
      .join('\n')}`,
  );
  for (const jail of jails.slice(2)) put(`jail.d/${jail}.local`, jailSection(jail));
  put('jail.d/vsftpd.local', jailSection('vsftpd', false));
  for (const filter of [...jails, 'vsftpd']) {
    const regex = isWeb(filter)
      ? '^<HOST> -.*"(GET|POST)[^"]*" (401|403|404)'
      : '^.*(Failed password|Invalid user).* from <HOST>';
    put(`filter.d/${filter}.conf`, `[Definition]\nfailregex = ${regex}\nignoreregex =\n`);
  }
  return dir;
}

// Where each jail puts its addresses, as the firewall audit reads it from the ban command
const BAN_COMMAND: Record<Firewall, { action: string; command: (jail: string) => string }> = {
  iptables: {
    action: 'iptables-multiport',
    command: (jail) => `iptables -w -I f2b-${jail} 1 -s <ip> -j REJECT`,
  },
  ipset: { action: 'iptables-ipset-proto6', command: (jail) => `ipset -exist add f2b-${jail} <ip> timeout 0` },
  nftables: {
    action: 'nftables-multiport',
    command: (jail) => `nft add element inet f2b-table addr-set-${jail} { <ip> }`,
  },
};

type ListSet = { entries: Set<string>; direction: 'in' | 'out' | 'both' };
const v6 = (ip: string) => ip.includes(':');
// iptables-save writes a mask behind every address
function maskOf(ip: string) {
  if (ip.includes('/')) return '';
  return v6(ip) ? '/128' : '/32';
}

function dumpFirewall(firewall: Firewall, byJail: Map<string, string[]>, lists: Map<string, ListSet>, fault: boolean) {
  const chains: string[] = [];
  const rules: string[] = [];
  const ipset: string[] = [];
  const nft: unknown[] = [];
  const addSet = (name: string, type: string, family: string, entries: string[]) => {
    ipset.push(`create ${name} ${type} family ${family} hashsize 1024 maxelem 262144`);
    for (const entry of entries) ipset.push(`add ${name} ${entry}`);
  };
  if (firewall === 'nftables') {
    nft.push({ table: { family: 'inet', name: 'f2b-table' } });
    nft.push({ chain: { family: 'inet', table: 'f2b-table', name: 'f2b-chain', hook: 'input', prio: -1 } });
  }
  let first = true;
  for (const [jail, all] of byJail) {
    // The faulty machine: one address missing from the first jail, one nobody banned in its place
    const ips = fault && first && all.length > 0 ? [...all.slice(1), '198.51.100.200'] : all;
    first = false;
    if (firewall === 'iptables') {
      chains.push(`:f2b-${jail} - [0:0]`);
      rules.push(`-A INPUT -p tcp -j f2b-${jail}`);
      for (const ip of ips) rules.push(`-A f2b-${jail} -s ${ip}${maskOf(ip)} -j REJECT`);
      rules.push(`-A f2b-${jail} -j RETURN`);
    } else if (firewall === 'ipset') {
      addSet(
        `f2b-${jail}`,
        'hash:ip',
        'inet',
        ips.filter((ip) => !v6(ip)),
      );
      rules.push(`-A INPUT -p tcp -m set --match-set f2b-${jail} src -j REJECT`);
      const six = ips.filter(v6);
      if (six.length) {
        addSet(`f2b-${jail}6`, 'hash:ip', 'inet6', six);
        rules.push(`-A INPUT -p tcp -m set --match-set f2b-${jail}6 src -j REJECT`);
      }
    } else {
      for (const [name, type, elem] of [
        [`addr-set-${jail}`, 'ipv4_addr', ips.filter((ip) => !v6(ip))],
        [`addr6-set-${jail}`, 'ipv6_addr', ips.filter(v6)],
      ] as const) {
        if (type === 'ipv6_addr' && !elem.length) continue;
        nft.push({ set: { family: 'inet', table: 'f2b-table', name, type, elem } });
        const match = { op: '==', left: { payload: { protocol: 'ip', field: 'saddr' } }, right: `@${name}` };
        nft.push({
          rule: { family: 'inet', table: 'f2b-table', chain: 'f2b-chain', expr: [{ match }, { drop: null }] },
        });
      }
    }
  }
  for (const [name, { entries, direction }] of lists) {
    for (const [set, family, own] of [
      [name, 'inet', [...entries].filter((e) => !v6(e))],
      [`${name}-6`, 'inet6', [...entries].filter(v6)],
    ] as const) {
      if (!own.length) continue;
      addSet(set, 'hash:net', family, own);
      if (direction !== 'out') rules.push(`-A INPUT -m set --match-set ${set} src -j DROP`);
      if (direction !== 'in') rules.push(`-A OUTPUT -m set --match-set ${set} dst -j DROP`);
    }
  }
  if (fault) addSet('old-blacklist', 'hash:ip', 'inet', ['198.51.100.201', '198.51.100.202']);
  return {
    iptables: ['*filter', ':INPUT ACCEPT [0:0]', ':OUTPUT ACCEPT [0:0]', ...chains, ...rules, 'COMMIT'].join('\n'),
    ipset: ipset.join('\n'),
    nft: JSON.stringify({ nftables: nft }),
    legacy: '',
  };
}

export function fakeFail2ban({ jails, ignoreip, past, firewall, fault = false }: FakeOptions): FakeFail2ban {
  const confDir = writeConfig(jails, ignoreip);
  const bans = [...past];
  const log = logOf(past);
  const started = new Set(jails);
  const sets = new Map<string, ListSet>();
  const settings = new Map<string, JailSettings>();
  const running = new Map<string, RawBan>();
  for (const ban of past) if (runs(ban)) running.set(`${ban.jail} ${ban.ip}`, ban);
  let level: Loglevel = 'INFO';
  let hostFile: HostActions | null = null;

  const note = (event: LogEvent, jail: string, ip: string) => log.push(logLine(now(), event, jail, ip));
  const known = (jail: string) => {
    if (!started.has(jail)) throw new AppError('NOT_FOUND', 'No such jail');
  };
  const held = (jail: string) => {
    known(jail);
    const kept = settings.get(jail) ?? {
      bantime: 3600,
      findtime: 600,
      maxretry: 5,
      ignoreip: [...ignoreip],
      increment: jail === 'sshd',
      factor: 1,
      maxtime: 604_800,
      usedns: 'warn' as const,
    };
    settings.set(jail, kept);
    return kept;
  };
  // Bans whose time is up leave, as fail2ban would take them out
  const current = () => {
    for (const [key, ban] of running) {
      if (runs(ban)) continue;
      running.delete(key);
      note('unban', ban.jail, ban.ip);
    }
    return [...running.values()].filter((b) => started.has(b.jail));
  };
  const addBan = (jail: string, ip: string, failures: number, site?: RawBan) => {
    const key = `${jail} ${ip}`;
    if (running.has(key)) return;
    const { domain = '', path = '' } = site ?? {};
    const ban: RawBan = { jail, ip, timeofban: now(), bantime: held(jail).bantime, failures, domain, path };
    bans.push(ban);
    running.set(key, ban);
    note('ban', jail, ip);
  };
  const dropBan = (jail: string, ip: string) => {
    if (running.delete(`${jail} ${ip}`)) note('unban', jail, ip);
  };
  const windows = () => Object.fromEntries([...started].map((j) => [j, held(j).findtime]));
  const status = (name: string) => {
    known(name);
    const bannedIps = current()
      .filter((b) => b.jail === name)
      .map((b) => b.ip);
    const failing = countAttempts(log, windows()).filter((a) => a.jail === name);
    return {
      name,
      currentlyFailed: failing.length,
      totalFailed: failing.reduce((n, a) => n + a.count, 0) + bans.filter((b) => b.jail === name).length * 5,
      currentlyBanned: bannedIps.length,
      totalBanned: bans.filter((b) => b.jail === name).length,
      bannedIps,
      fileList: logpathOf(name),
    };
  };

  // Something happens now and then: a failure, and at the fourth of an address, its ban
  const live = () => {
    const pick = past.length ? past[randomInt(past.length)] : undefined;
    if (!pick || !started.has(pick.jail)) return;
    const tries = randomInt(1, 5);
    for (let i = 0; i < tries; i++) note('found', pick.jail, pick.ip);
    if (tries === 4) addBan(pick.jail, pick.ip, held(pick.jail).maxretry, pick);
  };
  for (let i = 0; i < 6; i++) live();
  setInterval(live, randomInt(LIVE_MS, 2 * LIVE_MS));

  const writeFiles = async (dir: 'jail.d' | 'filter.d', files: { name: string; content: string | null }[]) => {
    for (const { content } of files) if (content !== null) checkConfigContent(dir, content);
    for (const { name, content } of files) {
      const file = configPath(confDir, dir, name);
      if (content === null) await rename(file, `${file}.bak`).catch(() => {});
      else await writeAtomic(file, content);
    }
    if (dir !== 'jail.d') return;
    // The reload: jails turned on start, those turned off or gone stop
    const configs = readJailConfigs(confDir);
    started.clear();
    for (const c of configs) if (c.enabled) started.add(c.name);
  };

  const connector: Fail2banConnector = {
    status: async () => ({ reachable: true, version: '1.1.0', error: null }),
    listJails: async () => [...started].map(status),
    jail: async (name) => status(name),
    jailConfigs: async () => readJailConfigs(confDir),
    ban: async (jail, target) => addBan(jail, target, 0),
    unban: async (jail, target) => dropBan(jail, target),
    unbanMany: async (jail, targets) => {
      for (const target of targets) dropBan(jail, target);
    },
    jailAction: async (jail, action) => {
      if (!readJailConfigs(confDir).some((c) => c.name === jail)) throw new AppError('NOT_FOUND', 'No such jail');
      if (action === 'stop') started.delete(jail);
      else started.add(jail);
    },
    jailSettings: async (jail) => structuredClone(held(jail)),
    setJailSettings: async (jail, { ignoreipAdd = [], ignoreipRemove = [], ...rest }) => {
      const kept = held(jail);
      const left = kept.ignoreip.filter((ip) => !ignoreipRemove.includes(ip));
      Object.assign(kept, rest, { ignoreip: [...new Set([...left, ...ignoreipAdd])] });
      return { persisted: true };
    },
    // No regex is run: a line with an address and the look of a failure counts as matched
    testFilter: async (jail, text, failregex) => {
      const lines = text.split('\n').filter((l) => l.trim());
      const hit = (l: string) => /\d+\.\d+\.\d+\.\d+/.test(l) && /fail|invalid|denied|refused| 40[134] /i.test(l);
      const matchedLines = lines.filter(hit);
      const missedLines = lines.filter((l) => !hit(l));
      return {
        filter: failregex ?? jail,
        lines: lines.length,
        matched: matchedLines.length,
        missed: missedLines.length,
        ignored: 0,
        regexes: [{ regex: failregex ?? '^.*(Failed password|Invalid user).* from <HOST>', hits: matchedLines.length }],
        matchedLines: matchedLines.slice(0, 20),
        missedLines: missedLines.slice(0, 20),
        error: null,
      };
    },
    configFiles: () => listConfigFiles(confDir),
    readConfigFile: (dir, name) => readConfigFile(confDir, dir, name),
    writeConfigFile: (dir, name, content) => writeFiles(dir, [{ name, content }]),
    writeConfigFiles: (dir, files) => writeFiles(dir, files),
    dryRunConfig: async (dir, _name, content) => checkConfigContent(dir, content),
    machineProfile: async () => {
      const { action } = BAN_COMMAND[firewall];
      const defaults = { banaction: action, banactionAllports: action.replace('multiport', 'allports') };
      return {
        tools: {
          iptables: true,
          ipset: firewall === 'ipset',
          nft: firewall === 'nftables',
          firewalld: false,
          ufw: false,
        },
        actions: [
          ...['iptables-multiport', 'iptables-allports', 'iptables-ipset-proto6', 'iptables-ipset-proto6-allports'],
          ...['nftables-multiport', 'nftables-allports', 'ufw', 'firewallcmd-ipset'],
        ],
        defaults: { ...defaults, ...Object.fromEntries(Object.entries(hostFile ?? {}).filter(([, v]) => v)) },
        hostFile,
        jails: [...started].map((jail) => ({ jail, actions: [action] })),
      };
    },
    setHostActions: async (actions) => {
      hostFile = actions.banaction || actions.banactionAllports ? actions : null;
    },
    configWritable: async () => true,
    loglevel: async () => level,
    setLoglevel: async (next) => {
      level = next;
      return { persisted: true };
    },
    activeBans: async (only) =>
      current()
        .filter((b) => !only || only.includes(b.jail))
        .map(toRow),
    recentBans: async (limit) => bans.slice(-limit).reverse().map(toRow),
    bansSince: async (since, limit, offset) => bans.filter((b) => b.timeofban >= since).slice(offset, offset + limit),
    jailActions: async (jail) => {
      known(jail);
      return [BAN_COMMAND[firewall].action];
    },
    actionProperty: async (jail, _action, property) =>
      property === 'actionban' ? BAN_COMMAND[firewall].command(jail) : null,
    firewall: async () => {
      const byJail = new Map([...started].map((jail) => [jail, [] as string[]]));
      for (const ban of current()) byJail.get(ban.jail)?.push(ban.ip);
      return dumpFirewall(firewall, byJail, sets, fault);
    },
    machineFacts: async () => ({
      dbFile: '/var/lib/fail2ban/fail2ban.sqlite3',
      dbPurgeAge: fault ? 86_400 : 7_776_000,
      logTarget: '/var/log/fail2ban.log',
      db: { readable: true, bytes: 4_800_000, bans: bans.length, oldestBan: bans[0]?.timeofban ?? null },
      log: { readable: !fault, bytes: fault ? null : 2_400_000 },
      increment: Object.fromEntries([...started].map((jail) => [jail, held(jail).increment ?? false])),
    }),
    jailChecks: async () => checksOf([...started], fault),
    siteChecks: async () => {
      const names = [...new Set(bans.map((b) => b.domain).filter((d) => d))].slice(0, 12) as string[];
      const site = (name: string, lines: number, cloudflare: number): SiteCheck => ({
        site: name,
        named: true,
        lines,
        cloudflare,
        state: siteState(lines, cloudflare),
      });
      const sites = names.map((name) => site(name, 200, 0));
      if (fault) sites.push(site('shop.example.com', 200, 180), site('blog.example.com', 200, 40));
      return { files: sites.length, unreadable: fault ? 1 : 0, sites };
    },
    logLines: async (query) => {
      current();
      return { path: '/var/log/fail2ban.log', readable: true, ...searchLog(log, query) };
    },
    attempts: async (asked) => ({ readable: true, attempts: countAttempts(log, asked) }),
    loadBlocklist: async (set, entries, direction) => {
      sets.set(set, { entries: new Set(entries), direction });
      return { ipv6Error: null };
    },
    dropBlocklist: async (set) => void sets.delete(set),
    addToBlocklist: async (set, entries, direction) => {
      const list = sets.get(set) ?? { entries: new Set<string>(), direction };
      for (const entry of entries) list.entries.add(entry);
      sets.set(set, list);
    },
    removeFromBlocklist: async (set, entries) => {
      for (const entry of entries) sets.get(set)?.entries.delete(entry);
    },
    setBlocklistDirection: async (set, direction) => {
      const list = sets.get(set);
      if (!list) return { families: 0, restored: 0 };
      list.direction = direction;
      const all = [...list.entries];
      return { families: Number(all.some((e) => !v6(e))) + Number(all.some(v6)), restored: 0 };
    },
    blocklistsHolding: async (names, ip) => names.filter((name) => sets.get(name)?.entries.has(ip)),
    assertBlocklists: () => {},
  };
  return { connector, sets: () => [...sets.keys()] };
}

// A healthy machine reads well everywhere; the faulty one gives each message of the page once
function checksOf(jails: string[], fault: boolean): JailChecks {
  const base = { source: 'file', files: 1, lines: 200, matched: 12, failures: 12, hint: null, detail: null } as const;
  const troubles = [
    { state: 'blind', matched: 0, failures: 30, hint: 'sshdSession' },
    { state: 'noSource', source: 'none', files: 0, lines: 0, matched: 0, failures: 0, detail: '/var/log/missing.log' },
    { state: 'filterError', matched: 0, failures: 0, detail: 'Unable to compile regular expression' },
    { state: 'quiet', matched: 0, failures: 0 },
  ] as const;
  const stale = (name: string, origin: JailChecks['stale'][number]['origin']) => ({
    file: `filter.d/${name}.conf`,
    packaged: `filter.d/${name}.conf.dpkg-dist`,
    used: true,
    origin,
  });
  return {
    jails: jails.map((jail, i) => ({ jail, state: 'ok', ...base, ...(fault ? troubles[i] : {}) })),
    stale: fault
      ? [
          stale('apache-auth', { state: 'stock', version: '1.0.2', own: [] }),
          stale('sshd', { state: 'own', version: '1.0.2', own: ['allowipv6'] }),
          stale('my-app', { state: 'unknown', version: null, own: [] }),
        ]
      : [],
  };
}

// Sixty days of bans for a machine without a history of its own, the same at each start
export function madeUpBans(jails: string[], seed: number, count = 220): RawBan[] {
  let state = seed;
  const random = () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  const pick = (n: number) => Math.floor(random() * n);
  const pool = Array.from(
    { length: 70 },
    () => `${[31, 45, 80, 91, 103, 141, 185, 193][pick(8)]}.${pick(250)}.${pick(250)}.${1 + pick(250)}`,
  );
  return Array.from({ length: count }, (): RawBan => {
    const jail = jails[pick(jails.length)] as string;
    const site = isWeb(jail)
      ? { domain: ['shop.example.com', 'blog.example.com'][pick(2)], path: '/wp-login.php' }
      : {};
    return {
      jail,
      ip: pool[pick(pool.length)] as string,
      // Denser towards today
      timeofban: now() - Math.floor(random() ** 2 * 60 * 86_400),
      bantime: [3600, 86_400, 604_800][pick(3)] as number,
      failures: 5,
      domain: '',
      path: '',
      ...site,
    };
  }).sort((a, b) => a.timeofban - b.timeofban);
}
