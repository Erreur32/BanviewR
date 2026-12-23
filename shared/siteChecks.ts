import { z } from 'zod';

// Whether a web server behind Cloudflare's proxy logs its visitors' own address, site by site, from
// the logs the running jails watch. Read where fail2ban runs: names and counts leave the machine,
// never a log line nor an address.

// ok: no Cloudflare address among the clients, or under one in twenty; masked: most clients are Cloudflare's, so a ban hits
// Cloudflare instead of the attacker; partial: some are; few: not enough lines to tell
export const SITE_STATES = ['masked', 'partial', 'ok', 'few'] as const;
export type SiteState = (typeof SITE_STATES)[number];

export const siteCheck = z.object({
  // The domain asked, or the log file's name when its lines name no site (named: false)
  site: z.string().max(253),
  named: z.boolean(),
  lines: z.number().int().min(0),
  cloudflare: z.number().int().min(0),
  state: z.enum(SITE_STATES),
});
export type SiteCheck = z.infer<typeof siteCheck>;

export const siteChecks = z.object({
  // Log files read, and those that could not be
  files: z.number().int().min(0),
  unreadable: z.number().int().min(0),
  sites: z.array(siteCheck).max(200),
});
export type SiteChecks = z.infer<typeof siteChecks>;

export const siteChecksResult = siteChecks.extend({
  // Jails holding a ban on a Cloudflare address right now: the same fault, seen from fail2ban
  cloudflareBans: z.array(z.object({ jail: z.string(), bans: z.number().int() })),
});
export type SiteChecksResult = z.infer<typeof siteChecksResult>;

const MIN_LINES = 5;
export function siteState(lines: number, cloudflare: number): SiteState {
  if (lines < MIN_LINES) return 'few';
  // A stray one now and then (Cloudflare's own services) is not a proxy hiding its visitors
  if (cloudflare * 20 < lines) return 'ok';
  return cloudflare * 2 >= lines ? 'masked' : 'partial';
}
