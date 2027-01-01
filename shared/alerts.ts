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
});
export type AlertRow = z.infer<typeof alertRow>;

export const alertsResult = z.object({
  alerts: z.array(alertRow),
  // Instances whose running bans could not be read: nothing found there proves nothing
  unchecked: z.array(z.number().int()),
});
export type AlertsResult = z.infer<typeof alertsResult>;
