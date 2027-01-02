import { z } from 'zod';
import { unreachableHost } from './fail2ban.ts';

// The state of every instance in one answer, for a monitoring tool or an AI: the same figures, levels
// and word as the dashboard

const period = z.object({
  bans: z.number().int(),
  uniqueIps: z.number().int(),
  // The same length of time just before; null when the history does not reach back that far
  previousBans: z.number().int().nullable(),
  // Percent against it, null without it or when it had no ban
  change: z.number().int().nullable(),
});

const jailCount = z.object({ running: z.number().int(), total: z.number().int() });

export const summary = z.object({
  at: z.string(),
  day: period,
  week: period,
  // Addresses banned over 24 hours, by how often they came back
  levels: z.object({
    info: z.number().int(),
    low: z.number().int(),
    medium: z.number().int(),
    high: z.number().int(),
    critical: z.number().int(),
  }),
  verdict: z.enum(['busy', 'rising', 'calm']),
  lastBan: z.object({ ip: z.string(), jail: z.string(), hostId: z.number().int(), bannedAt: z.string() }).nullable(),
  // Live, over the instances that answered
  bannedNow: z.number().int(),
  jails: jailCount,
  hosts: z.array(
    z.object({
      hostId: z.number().int(),
      name: z.string(),
      // Its fail2ban answered: bannedNow and jails are null otherwise
      answers: z.boolean(),
      bannedNow: z.number().int().nullable(),
      jails: jailCount.nullable(),
      dayBans: z.number().int(),
      weekBans: z.number().int(),
      lastBanAt: z.string().nullable(),
      // Only for an instance behind an agent
      agent: z.object({ online: z.boolean(), version: z.string().nullable() }).nullable(),
    }),
  ),
  unreachable: z.array(unreachableHost),
});
export type Summary = z.infer<typeof summary>;
