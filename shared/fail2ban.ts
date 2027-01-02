import { z } from 'zod';
import { countryCount, ipGeo, orgCount, placeCount } from './geoip.ts';
import { safeRangeId } from './safeRanges.ts';

// fail2ban's own settings, where `set <name> ...` expects a jail: "set logtarget banip 203.0.113.7"
// would send its log to a file named banip. Never taken as jail names.
const SERVER_SETTINGS = new Set([
  'loglevel',
  'logtarget',
  'syslogsocket',
  'allowipv6',
  'thread',
  'dbfile',
  'dbmaxmatches',
  'dbpurgeage',
]);
const notServerSetting = (name: string) => !SERVER_SETTINGS.has(name.toLowerCase());

// Passed to fail2ban-client as an argument: the first character rules out option-like names
export const jailName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/, 'Invalid jail name')
  .refine(notServerSetting, "One of fail2ban's own settings, not a jail");

// A very wide network would cut the host off from the world, its admins included
const MIN_PREFIX = { v4: 8, v6: 16 };
const notTooWide = (cidr: string) => {
  const [address, prefix] = cidr.split('/');
  return Number(prefix) >= (address?.includes(':') ? MIN_PREFIX.v6 : MIN_PREFIX.v4);
};

// Unbanning has no such limit: a wide ban set outside BanviewR must stay removable
export const unbanTarget = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);
export const banTarget = unbanTarget.refine((t) => !t.includes('/') || notTooWide(t), 'Network too wide');

// Seconds; -1 is a permanent ban
export const BANTIME_MAX = 10 * 365 * 86400;
// fail2ban's own log: what it writes there. NOTICE shows the bans, INFO the matches too, DEBUG much more.
export const LOGLEVELS = ['CRITICAL', 'ERROR', 'WARNING', 'NOTICE', 'INFO', 'DEBUG'] as const;
export const loglevel = z.enum(LOGLEVELS);
export type Loglevel = z.infer<typeof loglevel>;
export const loglevelResult = z.object({
  level: loglevel.nullable(),
  // Written to fail2ban.d too, so a restart keeps it
  persistable: z.boolean(),
});

// A new jail from the Jails page: a jail.d file, and a filter.d file when the failregex is new.
// Names that are also file names: no colon, unlike jailName.
export const newJailName = z
  .string()
  .regex(/^[A-Za-z0-9][\w.-]{0,40}$/, 'Letters, digits, dot, dash, underscore')
  .refine(notServerSetting, "One of fail2ban's own settings, not a jail");
export const filterName = z.string().regex(/^[A-Za-z0-9][\w.-]{0,80}$/, 'Invalid filter name');
export const jailPort = z
  .string()
  .trim()
  .max(100)
  .regex(/^[\w,:-]+$/, 'Names, numbers or ranges, separated by commas');
export const logPath = z
  .string()
  .trim()
  .max(500)
  .regex(/^\/[\w./*?@+-]+$/, 'An absolute path, wildcards allowed, no spaces');
export const jailCreateBody = z
  .object({
    name: newJailName,
    // An existing filter of filter.d, or a new one named after the jail
    filter: filterName.optional(),
    failregex: z.string().trim().min(1).max(4000).optional(),
    logpath: logPath,
    port: jailPort.optional(),
    maxretry: z.number().int().min(1).max(1000).optional(),
    findtime: z
      .number()
      .int()
      .min(1)
      .max(365 * 86400)
      .optional(),
    bantime: z
      .number()
      .int()
      .refine((v) => v === -1 || (v >= 1 && v <= BANTIME_MAX))
      .optional(),
  })
  .refine((b) => (b.filter === undefined) !== (b.failregex === undefined), 'An existing filter or a failregex');
export type JailCreate = z.infer<typeof jailCreateBody>;

// What a jail watches and closes, written to jail.d/zz-banviewr.local, then fail2ban reloads
export const jailSourceChange = z
  .object({ filter: filterName.optional(), logpath: logPath.optional(), port: jailPort.optional() })
  .refine((c) => Object.values(c).some((v) => v !== undefined), 'Nothing to change');
export type JailSourceChange = z.infer<typeof jailSourceChange>;

// Whether fail2ban looks up host names in the log: warn (default) uses them but says so, raw takes them as they are
export const USEDNS = ['yes', 'warn', 'no', 'raw'] as const;
export const jailSettings = z.object({
  bantime: z.number(),
  findtime: z.number(),
  maxretry: z.number(),
  // Addresses and networks fail2ban never bans in this jail
  ignoreip: z.array(z.string()),
  // Since 0.31.0, absent from older agents and from a fail2ban that does not know them:
  // a returning address banned longer each time (bantime x factor^n), up to maxtime (null: no limit)
  increment: z.boolean().optional(),
  factor: z.number().optional(),
  maxtime: z.number().nullable().optional(),
  usedns: z.enum(USEDNS).optional(),
});
export type JailSettings = z.infer<typeof jailSettings>;

// What changes, the rest stays. Applied at once; kept across fail2ban reloads when the config is writable.
export const jailSettingsChange = z
  .object({
    bantime: z
      .number()
      .int()
      .refine((v) => v === -1 || (v >= 1 && v <= BANTIME_MAX), 'Between 1 second and 10 years, or -1 for permanent')
      .optional(),
    findtime: z
      .number()
      .int()
      .min(1)
      .max(365 * 86400)
      .optional(),
    maxretry: z.number().int().min(1).max(1000).optional(),
    ignoreipAdd: z.array(unbanTarget).max(50).optional(),
    ignoreipRemove: z.array(z.string().min(1).max(64)).max(50).optional(),
    increment: z.boolean().optional(),
    factor: z.number().min(1).max(100).optional(),
    maxtime: z.number().int().min(60).max(BANTIME_MAX).optional(),
    usedns: z.enum(USEDNS).optional(),
  })
  .refine((c) => Object.values(c).some((v) => v !== undefined), 'Nothing to change');
export type JailSettingsChange = z.infer<typeof jailSettingsChange>;

export const jailSettingsResult = z.object({
  settings: jailSettings,
  // Changes are written to jail.d/zz-banviewr.local too, so fail2ban keeps them when it reloads
  persistable: z.boolean(),
});

// A manual ban can end before the jail's bantime: BanviewR unbans it then
export const banBody = z.object({
  target: banTarget,
  duration: z.number().int().min(60).max(BANTIME_MAX).optional(),
});

// One address banned on several instances at once, each in the jail chosen for it. Every instance
// answers on its own: one refusing or out of reach never stops the others.
export const banEverywhereBody = z.object({
  target: banTarget,
  on: z
    .array(z.object({ hostId: z.number().int().positive(), jail: jailName }))
    .min(1)
    .max(50)
    .refine((list) => new Set(list.map((o) => o.hostId)).size === list.length, 'One jail per instance'),
});
export const banEverywhereResult = z.object({
  results: z.array(
    z.object({
      hostId: z.number().int(),
      jail: z.string(),
      ok: z.boolean(),
      code: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});
export type BanEverywhereResult = z.infer<typeof banEverywhereResult>;

// Several addresses at once: each one checked on its own, the refused ones listed in the answer
export const BAN_MANY_MAX = 500;
export const banManyBody = z.object({
  targets: z.array(z.string().trim().min(1).max(64)).min(1).max(BAN_MANY_MAX),
  duration: banBody.shape.duration,
});
export const banManyResult = z.object({
  banned: z.number().int(),
  failed: z.array(z.object({ target: z.string(), error: z.string() })),
});
export type BanManyResult = z.infer<typeof banManyResult>;

// Log lines run through the jail's filter (or a failregex typed in) with fail2ban-regex
export const FILTER_TEST_MAX = 200_000;
export const filterTestBody = z.object({
  lines: z.string().min(1).max(FILTER_TEST_MAX),
  // fail2ban-regex also takes a file or a filter name in this place: a typed regex must hold an address
  // tag and look like neither, or it could read any file of the machine
  failregex: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine((r) => /<(HOST|ADDR|IP4|IP6|CIDR|DNS|F-ID)>/.test(r), 'Needs <HOST> (or <ADDR>, <F-ID>...)')
    .refine((r) => !/^[\w./~-]+(\[.*\])?$/s.test(r) && !/^[./~]/.test(r), 'Must be a regex, not a file or filter name')
    .optional(),
});
export const filterTestResult = z.object({
  // The filter or regex that was used
  filter: z.string(),
  lines: z.number(),
  matched: z.number(),
  missed: z.number(),
  ignored: z.number(),
  regexes: z.array(z.object({ regex: z.string(), hits: z.number() })),
  // The first ones of each
  matchedLines: z.array(z.string()),
  missedLines: z.array(z.string()),
  // fail2ban-regex's own message: a regex that does not compile, an unknown filter
  error: z.string().nullable(),
});
export type FilterTestResult = z.infer<typeof filterTestResult>;

export const jailAction = z.enum(['start', 'stop', 'reload']);
export type JailAction = z.infer<typeof jailAction>;

export const jailStatus = z.object({
  name: z.string(),
  currentlyFailed: z.number(),
  totalFailed: z.number(),
  currentlyBanned: z.number(),
  totalBanned: z.number(),
  bannedIps: z.array(z.string()),
  fileList: z.string(),
});
export type JailStatus = z.infer<typeof jailStatus>;

export const jailConfig = z.object({
  name: z.string(),
  enabled: z.boolean(),
  filter: z.string().nullable(),
  // Seconds, -1 means permanent, null when not set or not readable
  bantime: z.number().nullable(),
  findtime: z.number().nullable(),
  maxretry: z.number().nullable(),
  // As written, %(sshd_log)s and the like included; absent from agents older than 0.31.0
  logpath: z.string().nullable().optional(),
  port: z.string().nullable().optional(),
});
export type JailConfig = z.infer<typeof jailConfig>;

// A jail fail2ban runs, or a stopped one found in the config
// hostId: set by the global view, where the name is `<instance>/<jail>`
export const jailRow = jailStatus.extend({
  running: z.boolean(),
  config: jailConfig.nullable(),
  hostId: z.number().int().optional(),
});
export type JailRow = z.infer<typeof jailRow>;

export const banRow = z.object({
  ip: z.string(),
  jail: z.string(),
  bannedAt: z.string(),
  // Seconds, -1 means permanent
  bantime: z.number(),
  failures: z.number(),
});
export type BanRow = z.infer<typeof banRow>;

// Global view: an instance whose fail2ban did not answer, so the page can say the figures are partial
export const unreachableHost = z.object({ hostId: z.number().int(), name: z.string() });
export type UnreachableHost = z.infer<typeof unreachableHost>;

// A ban as the API answers it, with where the address comes from.
// hostId: set by the global view (/api/all), where rows of several instances mix
export const locatedBan = banRow.extend({
  geo: ipGeo,
  hostId: z.number().int().optional(),
  // A published CDN, public DNS or crawler range: banning it is rarely what was meant
  safe: safeRangeId.nullable().optional(),
  // The site the ban was about ('' none named, null not read yet): history since 0.54.0, running bans
  // since 0.56.0 (from the history, synced once a minute)
  domain: z.string().nullable().optional(),
  path: z.string().nullable().optional(),
});
export type LocatedBan = z.infer<typeof locatedBan>;

// The ban history, newest first. A caller that keeps up reads from its last bannedAt (since, included,
// so it drops the rows it has already); a page further back is the same window with an offset.
export const historyQuery = z.object({
  ip: z.union([z.ipv4(), z.ipv6()]).optional(),
  jail: jailName.optional(),
  since: z.iso.datetime({ offset: true }).optional(),
  // Excluded
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export type HistoryQuery = z.infer<typeof historyQuery>;
// more: older rows match too
export const historyResult = z.object({ bans: z.array(locatedBan), more: z.boolean() });

export const banStats = z.object({
  totalBans: z.number(),
  uniqueIps: z.number(),
  topIps: z.array(z.object({ ip: z.string(), count: z.number(), geo: ipGeo })),
  // Sorted by bans, addresses with no known country left out
  countries: z.array(countryCount),
  // Places of the banned addresses, busiest first; empty without the city database
  places: z.array(placeCount).default([]),
  // Top network operators, same rule as countries
  orgs: z.array(orgCount),
  // hostId, here and in slots: global view only, so nobody has to split `<instance>/<jail>`
  topJails: z.array(
    z.object({ jail: z.string(), bans: z.number(), failures: z.number(), hostId: z.number().int().optional() }),
  ),
  // Global view: the totals of each instance, those without a ban included
  hosts: z
    .array(z.object({ hostId: z.number().int(), name: z.string(), bans: z.number(), uniqueIps: z.number() }))
    .optional(),
  // Hourly slots per jail, `at` in unix seconds: the reader folds them in its own time zone
  slots: z.array(z.object({ at: z.number(), jail: z.string(), bans: z.number(), hostId: z.number().int().optional() })),
  // Oldest ban kept for the instance, unix seconds, null without any: a comparison with an earlier
  // window only means something when the history reaches back that far
  firstBanAt: z.number().nullable(),
});
export type BanStats = z.infer<typeof banStats>;

export const threatRow = z.object({
  ip: z.string(),
  bans: z.number(),
  jails: z.array(z.string()),
  // First and last ban inside the window
  firstBanAt: z.string(),
  lastBanAt: z.string(),
  geo: ipGeo,
  // Global view only: the instances that banned the address
  hostIds: z.array(z.number().int()).optional(),
});
export type ThreatRow = z.infer<typeof threatRow>;

// Every address and network fail2ban never bans on an instance, across its running jails
export const ignoreOverview = z.object({
  jails: z.array(z.string()),
  entries: z.array(
    z.object({
      entry: z.string(),
      // The jails ignoring it; all of them when it comes from [DEFAULT] or is set everywhere
      jails: z.array(z.string()),
    }),
  ),
  // The address the request came from, and the entries covering it: am I safe from my own bans?
  you: z.object({ ip: z.string(), coveredBy: z.array(z.string()) }),
});
export type IgnoreOverview = z.infer<typeof ignoreOverview>;

// The sites attacked, from the log lines fail2ban keeps with each ban (web jails)
export const domainStats = z.object({
  domains: z.array(
    z.object({
      domain: z.string(),
      bans: z.number(),
      ips: z.number(),
      // Jails, named instance/jail in the global view
      jails: z.array(z.string()),
      paths: z.array(z.object({ path: z.string(), bans: z.number() })),
      lastBanAt: z.string(),
      topIps: z.array(z.object({ ip: z.string(), count: z.number(), geo: ipGeo })),
    }),
  ),
  // Bans of the period naming a site, and those whose lines were not read yet (agent before 0.54.0)
  withDomain: z.number(),
  unread: z.number(),
});
export type DomainStats = z.infer<typeof domainStats>;
