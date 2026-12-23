import { z } from 'zod';

// Whether each running jail can see what it is meant to catch: its own log (files or journal) read
// where fail2ban runs, its last lines put through its filter with fail2ban-regex. Only counts leave
// the machine: no log line, no address, no user name.

// ok: the filter matches lines; quiet: nothing to catch in the last lines; blind: refused sign-ins in
// the log that no jail reading it matches; noSource: its files cannot be read; unknown: cannot be told from here (no
// journal reader); filterError: fail2ban-regex refused the filter
export const JAIL_CHECK_STATES = ['ok', 'quiet', 'blind', 'noSource', 'unknown', 'filterError'] as const;
export type JailCheckState = (typeof JAIL_CHECK_STATES)[number];

// A known cause, said by name: sshdSession, sshd lines written by OpenSSH 9.8+ as sshd-session that
// the filter does not know; staleFilter, the package shipped a newer version of the jail's filter
export const JAIL_CHECK_HINTS = ['sshdSession', 'staleFilter'] as const;

export const jailCheck = z.object({
  jail: z.string().max(128),
  state: z.enum(JAIL_CHECK_STATES),
  source: z.enum(['file', 'journal', 'none']),
  // Files read (logpath globs give several), lines read, lines the filter matched, lines that look
  // like a failure (failed, invalid, denied...) among them
  files: z.number().int().min(0),
  lines: z.number().int().min(0),
  matched: z.number().int().min(0),
  failures: z.number().int().min(0),
  hint: z.enum(JAIL_CHECK_HINTS).nullable(),
  // The file that could not be read, or fail2ban-regex's message
  detail: z.string().max(500).nullable(),
});
export type JailCheck = z.infer<typeof jailCheck>;

// Whether the filter kept is only fail2ban's own older one (stock), holds changes made here (own: the
// names of these settings, never their content) or cannot be told (unknown). version: the release it
// comes from, null when its settings are already those of the new file
export const filterOrigin = z.object({
  state: z.enum(['stock', 'own', 'unknown']),
  version: z.string().max(20).nullable(),
  own: z.array(z.string().max(64)).max(20),
});
export type FilterOrigin = z.infer<typeof filterOrigin>;

// A config file the package updated without replacing it (kept because it was changed here):
// file is the one fail2ban reads, packaged the newer one next to it (.dpkg-dist, .rpmnew...)
export const staleConfig = z.object({
  file: z.string().max(512),
  packaged: z.string().max(512),
  // The filter of a running jail: the one that can make it blind. The rest (unused actions,
  // jail.conf under a jail.local) is said, not warned about. Agents 0.59.0 do not say: false.
  used: z.boolean().default(false),
  // The filter of a running jail only; agents before 0.68.0 do not say
  origin: filterOrigin.optional(),
});
export type StaleConfig = z.infer<typeof staleConfig>;

export const jailChecks = z.object({
  jails: z.array(jailCheck).max(500),
  stale: z.array(staleConfig).max(200),
});
export type JailChecks = z.infer<typeof jailChecks>;

export const jailChecksResult = jailChecks.extend({
  // When this result was read: kept a few minutes, "Check again" asks for a fresh one
  checkedAt: z.string(),
});
export type JailChecksResult = z.infer<typeof jailChecksResult>;

export const jailChecksQuery = z.object({
  fresh: z.enum(['1']).optional(),
});

// Problems only, as the watch compares them between two runs: "blind:sshd", "stale:filter.d/sshd.conf"
export function jailCheckIssues(checks: JailChecks): string[] {
  const issues = [
    ...checks.jails
      .filter((j) => ['blind', 'noSource', 'filterError'].includes(j.state))
      .map((j) => `${j.state}:${j.jail}`),
    ...checks.stale.filter((s) => s.used).map((s) => `stale:${s.file}`),
  ];
  return [...new Set(issues)].sort((a, b) => a.localeCompare(b));
}
