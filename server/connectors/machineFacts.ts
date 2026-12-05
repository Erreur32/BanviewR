import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import type { MachineFacts } from '../../shared/diagnostics.ts';
import { databaseStats } from './sqliteReader.ts';

// fail2ban-client answers "Current database file is:\n`- /var/lib/fail2ban/fail2ban.sqlite3":
// the value is the last line, after "`- ". "None" means not set.
export function lastValue(output: string) {
  const line = output.trim().split('\n').at(-1)?.trim() ?? '';
  const value = line.replace(/^`-\s*/, '').trim();
  return value === '' || value === 'None' ? null : value;
}

// "86400seconds", or a bare number on older versions
export function parsePurgeAge(output: string) {
  const value = lastValue(output)?.replace(/seconds$/, '');
  if (!value) return null;
  const age = Number(value);
  return Number.isFinite(age) ? age : null;
}

// "True", "true", "1": on; "None", "False", "0": off
export const parseFlag = (output: string) => /^(true|1|yes|on)$/i.test(output.trim());

async function logFile(target: string | null) {
  // SYSTEMD-JOURNAL, STDOUT, STDERR, SYSLOG: nothing to read as a file
  if (!target?.startsWith('/')) return { readable: false, bytes: null };
  try {
    await access(target, constants.R_OK);
    return { readable: true, bytes: (await stat(target)).size };
  } catch {
    return { readable: false, bytes: null };
  }
}

// Every answer read on its own: one fail2ban cannot give leaves its value null, not the whole report
export async function readMachineFacts(
  command: (args: string[]) => Promise<string>,
  jails: string[],
  dbPath: string,
): Promise<MachineFacts> {
  const ask = (args: string[]) => command(args).catch(() => null);
  const [dbFile, purge, logTarget] = await Promise.all([
    ask(['get', 'dbfile']),
    ask(['get', 'dbpurgeage']),
    ask(['get', 'logtarget']),
  ]);
  const flags = await Promise.all(jails.map((jail) => ask(['get', jail, 'bantime.increment'])));
  const target = logTarget === null ? null : lastValue(logTarget);
  return {
    dbFile: dbFile === null ? null : lastValue(dbFile),
    dbPurgeAge: purge === null ? null : parsePurgeAge(purge),
    logTarget: target,
    db: databaseStats(dbPath),
    log: await logFile(target),
    increment: Object.fromEntries(jails.map((jail, i) => [jail, flags[i] == null ? null : parseFlag(flags[i])])),
  };
}
