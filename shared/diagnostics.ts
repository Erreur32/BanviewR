import { z } from 'zod';

// What fail2ban and its files look like from where BanviewR reads them (this server, or the agent
// on the instance's machine): read-only facts, turned into checks by the central.
export const machineFacts = z.object({
  // As fail2ban says it; null when it did not say
  dbFile: z.string().max(4096).nullable(),
  dbPurgeAge: z.number().nullable(),
  logTarget: z.string().max(4096).nullable(),
  // The database as BanviewR reads it
  db: z.object({
    readable: z.boolean(),
    bytes: z.number().nullable(),
    bans: z.number().nullable(),
    oldestBan: z.number().nullable(),
  }),
  // fail2ban's own log file: on the host and not mounted, it reads as missing
  log: z.object({ readable: z.boolean(), bytes: z.number().nullable() }),
  // bantime.increment per running jail, null when fail2ban did not say
  increment: z.record(z.string().max(128), z.boolean().nullable()),
});
export type MachineFacts = z.infer<typeof machineFacts>;

export const DIAGNOSTIC_CHECKS = ['socket', 'database', 'purge', 'log', 'firewall', 'increment', 'recidive'] as const;
export const diagnosticCheck = z.object({
  id: z.enum(DIAGNOSTIC_CHECKS),
  status: z.enum(['ok', 'info', 'warn', 'fail']),
  // Which message: diagnostics.checks.<id>.<variant>
  variant: z.string(),
  // Values for the message: counts, paths, names
  params: z.record(z.string(), z.union([z.string(), z.number()])),
});
export type DiagnosticCheck = z.infer<typeof diagnosticCheck>;

export const diagnosticResult = z.object({
  agent: z.boolean(),
  checks: z.array(diagnosticCheck),
});
export type DiagnosticResult = z.infer<typeof diagnosticResult>;
