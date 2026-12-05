import { z } from 'zod';

// fail2ban's own log (fail2ban.log), read where fail2ban runs: this server or the agent's machine.
export const logEvent = z.enum(['found', 'ban', 'unban', 'restore', 'already']);
export type LogEvent = z.infer<typeof logEvent>;

export const logLine = z.object({
  // Epoch ms, the machine's local time put back to UTC
  time: z.number(),
  logger: z.string().max(64),
  level: z.string().max(16),
  message: z.string().max(2000),
  jail: z.string().max(128).nullable(),
  ip: z.string().max(64).nullable(),
  event: logEvent.nullable(),
});
export type LogLine = z.infer<typeof logLine>;

export const LOG_PAGE = 200;
export const logQuery = z.object({
  // An address, or a network: lines about the addresses it holds
  ip: z.string().trim().max(64).optional(),
  jail: z.string().trim().max(128).optional(),
  // Plain text, case ignored
  q: z.string().trim().max(200).optional(),
  // Only lines that say something about an address (found, ban, unban)
  events: z.union([z.boolean(), z.stringbool()]).optional(),
  level: z.enum(['ERROR', 'WARNING', 'NOTICE', 'INFO']).optional(),
  // Lines older than this (epoch ms): the next page
  before: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(LOG_PAGE),
});
export type LogQuery = z.infer<typeof logQuery>;

export const logResult = z.object({
  // fail2ban's log target; null when it is not a file (journal, syslog) or fail2ban did not say
  path: z.string().max(4096).nullable(),
  readable: z.boolean(),
  // Newest first
  lines: z.array(logLine),
  more: z.boolean(),
});
export type LogResult = z.infer<typeof logResult>;

// Failures counted per address and jail since the jail's findtime, or since its last ban there
export const attempt = z.object({
  jail: z.string().max(128),
  ip: z.string().max(64),
  count: z.number().int(),
  last: z.number(),
});
export type Attempt = z.infer<typeof attempt>;

export const attemptsResult = z.object({
  readable: z.boolean(),
  attempts: z.array(
    attempt.extend({
      maxretry: z.number().int(),
      findtime: z.number(),
    }),
  ),
});
export type AttemptsResult = z.infer<typeof attemptsResult>;
