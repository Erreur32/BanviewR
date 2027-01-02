import { z } from 'zod';

// What deserves a look, gathered for the dashboard from the checks each page shows on its own

const ALERT_KINDS = [
  // Cloudflare's own addresses banned right now: visitors behind its proxy are cut off
  'cloudflareBanned',
  // Sites logging Cloudflare's address in place of the visitor's: the cause of the above
  'sitesMasked',
  // Jails that no longer see what they must catch, logs BanviewR cannot read (proves nothing about
  // fail2ban), and filters left behind by an upgrade
  'jailsBlind',
  'jailsUnreadable',
  'filtersStale',
  // Bans missing from the firewall, then its layers not agreeing
  'firewall',
  'firewallAlign',
  // The firewall, or the tool some jails ban with, could not be read: the two above say nothing then
  'firewallUnread',
  // From the diagnostics: fail2ban's database or log, recidive with no log to read, a history shorter
  // than its growing bans need; then jails enabled in the config and not running
  'f2bDatabase',
  'f2bLog',
  'recidiveBlind',
  'historyShort',
  'jailsStopped',
  'blocklist',
  'agentOutdated',
  'agentUpdate',
  // Bans sent to Cloudflare: failed, asked to slow down for long, removals waiting for a person, nearly full, bans left out
  'cloudflareError',
  'cloudflareWaiting',
  'cloudflareHeld',
  'cloudflareFull',
  'cloudflareCapped',
  'notification',
  'geoip',
  'geoipMissing',
] as const;
// The page where it is explained and set right; admin: only admins can open it. opens: 'check', on the
// check of the instance concerned; 'pick', on that instance (the page shows one at a time)
export const ALERT_PAGES = {
  cloudflareBanned: { to: '/external/cloudflare', admin: true, opens: 'check' },
  sitesMasked: { to: '/external/cloudflare', admin: true, opens: 'check' },
  jailsBlind: { to: '/instances', admin: false, opens: 'check' },
  jailsUnreadable: { to: '/instances', admin: false, opens: 'check' },
  filtersStale: { to: '/instances', admin: false, opens: 'check' },
  firewall: { to: '/firewall', admin: false, opens: 'pick' },
  firewallAlign: { to: '/firewall', admin: false, opens: 'pick' },
  firewallUnread: { to: '/firewall', admin: false, opens: 'pick' },
  f2bDatabase: { to: '/instances', admin: false, opens: 'check' },
  f2bLog: { to: '/instances', admin: false, opens: 'check' },
  recidiveBlind: { to: '/instances', admin: false, opens: 'check' },
  historyShort: { to: '/instances', admin: false, opens: 'check' },
  jailsStopped: { to: '/jails', admin: false, opens: 'pick', tab: 'jails' },
  blocklist: { to: '/blocklists', admin: false, opens: 'pick', tab: 'lists' },
  agentOutdated: { to: '/instances', admin: false },
  agentUpdate: { to: '/instances', admin: false },
  cloudflareError: { to: '/external/cloudflare', admin: true },
  cloudflareWaiting: { to: '/external/cloudflare', admin: true },
  cloudflareHeld: { to: '/external/cloudflare', admin: true },
  cloudflareFull: { to: '/external/cloudflare', admin: true },
  cloudflareCapped: { to: '/external/cloudflare', admin: true },
  notification: { to: '/admin/notifications', admin: true },
  geoip: { to: '/external/geoip', admin: true },
  geoipMissing: { to: '/external/geoip', admin: true },
} as const satisfies Record<
  (typeof ALERT_KINDS)[number],
  { to: string; admin: boolean; opens?: 'check' | 'pick'; tab?: string }
>;

// The same page as a path, for a link from another tool
export function alertPath(kind: (typeof ALERT_KINDS)[number], hostId: number | null) {
  const page: { to: string; opens?: string; tab?: string } = ALERT_PAGES[kind];
  const path = page.tab ? `${page.to}/${page.tab}` : page.to;
  return page.opens === 'check' && hostId !== null ? `${path}?check=${hostId}` : path;
}

export const ALERT_LEVELS = ['danger', 'warn', 'info'] as const;

export const alertRow = z.object({
  kind: z.enum(ALERT_KINDS),
  level: z.enum(ALERT_LEVELS),
  // null: about BanviewR itself, not one instance
  hostId: z.number().int().nullable(),
  count: z.number().int().min(0),
  // Jails, sites, lists or channels concerned, and addresses: the first ones only, count has them all
  names: z.array(z.string()),
  ips: z.array(z.string()),
  // First seen by BanviewR; one that comes back within the hour keeps its date
  since: z.string(),
  // The page of BanviewR about it, to put after its address
  path: z.string(),
});
export type AlertRow = z.infer<typeof alertRow>;

export const alertsResult = z.object({
  alerts: z.array(alertRow),
  // Instances whose running bans could not be read: nothing found there proves nothing
  unchecked: z.array(z.number().int()),
  // Warnings on BanviewR's own settings (Cloudflare, notifications, geolocation), told in full to a
  // signed-in admin only: how many there are. 0 for that admin, and for a token kept to some instances
  reserved: z.number().int(),
});
export type AlertsResult = z.infer<typeof alertsResult>;
