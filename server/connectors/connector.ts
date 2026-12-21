import type { BlocklistRules } from '../../shared/agents.ts';
import type { BlocklistDirection } from '../../shared/blocklists.ts';
import type { ConfigDir, ConfigFile, HostActions, MachineProfile } from '../../shared/config.ts';
import type { MachineFacts } from '../../shared/diagnostics.ts';
import type {
  BanRow,
  FilterTestResult,
  JailAction,
  JailConfig,
  JailSettings,
  JailSettingsChange,
  JailStatus,
  Loglevel,
} from '../../shared/fail2ban.ts';
import type { HostStatus } from '../../shared/hosts.ts';
import type { JailChecks } from '../../shared/jailChecks.ts';
import type { Attempt, LogQuery, LogResult } from '../../shared/logs.ts';
import type { SiteChecks } from '../../shared/siteChecks.ts';
import type { hosts } from '../db/schema.ts';
import type { RawBan } from './sqliteReader.ts';

// The only way routes reach an instance: local socket today, remote agent later.
// Everything but status() throws an AppError when fail2ban cannot answer.
export interface Fail2banConnector {
  status(): Promise<HostStatus>;
  listJails(): Promise<JailStatus[]>;
  jail(name: string): Promise<JailStatus>;
  jailConfigs(): Promise<JailConfig[]>;
  // by: who asked, for the log of an agent's machine (a local fail2ban has no use for it)
  ban(jail: string, target: string, by?: string): Promise<void>;
  unban(jail: string, target: string, by?: string): Promise<void>;
  jailAction(jail: string, action: JailAction, by?: string): Promise<void>;
  // Several addresses or networks out of a jail at once
  unbanMany(jail: string, targets: string[], by?: string): Promise<void>;
  // What fail2ban runs with now, which may differ from the files after a change
  jailSettings(jail: string): Promise<JailSettings>;
  // Log lines through the jail's filter, or through failregex when given (fail2ban-regex)
  testFilter(jail: string, lines: string, failregex?: string): Promise<FilterTestResult>;
  // fail2ban's config files for the editor (jail.conf, jail.local, jail.d, filter.d) and their content
  configFiles(): Promise<{ files: ConfigFile[]; writable: ('jail.d' | 'filter.d')[] }>;
  readConfigFile(dir: ConfigDir, name: string): Promise<string>;
  // A .local file of jail.d or filter.d written (null: set aside), the config tested, fail2ban reloaded.
  // Anything wrong, a jail lost on reload included, puts the old file back.
  writeConfigFile(dir: 'jail.d' | 'filter.d', name: string, content: string | null, by?: string): Promise<void>;
  // Several files of one folder at once (content null: set aside): one test, one reload, all or none
  writeConfigFiles(
    dir: 'jail.d' | 'filter.d',
    files: { name: string; content: string | null }[],
    by?: string,
  ): Promise<void>;
  // Firewall programs, action.d files, [DEFAULT] banactions and the actions of the running jails
  machineProfile(): Promise<MachineProfile>;
  // fail2ban's config test with this file in place, on a copy: throws why this machine would refuse it
  dryRunConfig(dir: 'jail.d' | 'filter.d', name: string, content: string): Promise<void>;
  // This machine's own [DEFAULT] banactions in HOST_FILE (both null: file set aside), tested,
  // reloaded, put back if anything goes wrong
  setHostActions(actions: HostActions, by?: string): Promise<void>;
  // Whether a change can also be written to the instance's jail.d, so a fail2ban reload keeps it
  configWritable(): Promise<boolean>;
  // Applied at once, then written to jail.d when it can be
  setJailSettings(jail: string, change: JailSettingsChange, by?: string): Promise<{ persisted: boolean }>;
  // fail2ban's log level (null: not understood), and setting it at once, then in fail2ban.d when it can be
  loglevel(): Promise<Loglevel | null>;
  setLoglevel(level: Loglevel, by?: string): Promise<{ persisted: boolean }>;
  // jails: only those (an agent older than AGENT_JAIL_FILTER_VERSION gives them all)
  activeBans(jails?: string[]): Promise<BanRow[]>;
  recentBans(limit: number): Promise<BanRow[]>;
  // Oldest first, read page by page: a first import can hold years of bans
  bansSince(since: number, limit: number, offset: number): Promise<RawBan[]>;
  jailActions(jail: string): Promise<string[]>;
  // One setting of a jail action as fail2ban holds it, <tags> included. null when it has no such setting.
  actionProperty(jail: string, action: string, property: string): Promise<string | null>;
  firewall(): Promise<FirewallDump>;
  // fail2ban's database and log settings, and whether BanviewR can read them, for the diagnostics
  machineFacts(): Promise<MachineFacts>;
  // Each running jail's last log lines through its filter, and config files the package updated
  // next to the ones kept: counts only, read where fail2ban runs
  jailChecks(): Promise<JailChecks>;
  // Sites whose log shows Cloudflare's addresses instead of the visitors': names and counts only
  siteChecks(): Promise<SiteChecks>;
  // fail2ban's own log, newest first, filtered there
  logLines(query: LogQuery): Promise<LogResult>;
  // Failures per address and jail in each jail's window (findtime in seconds, by jail)
  attempts(windows: Record<string, number>): Promise<{ readable: boolean; attempts: Attempt[] }>;
  // Fills the ipsets `set` (IPv4) and `set-6` (IPv6), swapped in at once, and blocks them in the
  // direction asked. An IPv6 part that cannot load leaves the IPv4 one in force: ipv6Error says why.
  loadBlocklist(
    set: string,
    entries: string[],
    direction: BlocklistDirection,
  ): Promise<{ ipv6Error: string | null; refused?: number; refused6?: number }>;
  // Removes the rules and the ipsets, nothing to do when they are gone
  dropBlocklist(set: string): Promise<void>;
  // A few entries in or out of the list, the rest kept. Adding creates the set and its rules when
  // missing; entries already there, or already gone, are fine.
  addToBlocklist(set: string, entries: string[], direction: BlocklistDirection): Promise<void>;
  removeFromBlocklist(set: string, entries: string[]): Promise<void>;
  // The rules of a loaded list moved to another direction, or put back when the firewall lost them.
  // Says how many families (IPv4, IPv6) have a set and how many rules were missing; null when an
  // older agent cannot tell.
  setBlocklistDirection(set: string, direction: BlocklistDirection): Promise<BlocklistRules>;
  // The sets among `sets` holding ip, as the firewall has them now
  blocklistsHolding(sets: string[], ip: string): Promise<string[]>;
  // Throws, saying why, when lists cannot be loaded on this instance (an agent without AGENT_BLOCKLISTS)
  assertBlocklists(): void;
}

// Raw output of the firewall tools, null when one could not be read (missing, no permission)
// legacy: the iptables-legacy rules alone ('' when that module is not even loaded), also part of
// iptables; undefined from an agent before 0.51.0
export type FirewallDump = {
  iptables: string | null;
  ipset: string | null;
  nft: string | null;
  legacy?: string | null;
};

export type ConnectorFactory = (host: typeof hosts.$inferSelect) => Fail2banConnector;
