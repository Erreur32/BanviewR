import { statSync } from 'node:fs';
import type { BanRow } from '../../shared/fail2ban.ts';
import { AppError } from '../appError.ts';
import { banTarget } from '../banTarget.ts';
import { openReadOnly, type SqliteDb } from './sqliteDriver.ts';

// fail2ban.sqlite3 belongs to fail2ban: always opened read-only, never migrated.
// An unreadable database is an error, an empty list would read as "no bans".
function withDb<T>(dbPath: string, read: (db: SqliteDb) => T) {
  let db: SqliteDb | undefined;
  try {
    db = openReadOnly(dbPath);
    return read(db);
  } catch {
    throw new AppError('UNAVAILABLE', 'fail2ban database not readable');
  } finally {
    db?.close();
  }
}

const FAILURES = `COALESCE(json_extract(data, '$.failures'), bancount)`;
const BAN_COLUMNS = `ip, jail, timeofban, bantime, ${FAILURES} AS failures`;
// A busy host can hold many active bans, the list stays bounded: reaching it means some were left out
export const ACTIVE_BANS_MAX = 5000;

// domain and path: the site the ban was about, from its matched lines ('' none); absent from an
// agent before 0.54.0
export type RawBan = {
  ip: string;
  jail: string;
  timeofban: number;
  bantime: number;
  failures: number;
  domain?: string;
  path?: string;
};

const toBanRow = ({ timeofban, ...ban }: RawBan): BanRow => ({
  ...ban,
  bannedAt: new Date(timeofban * 1000).toISOString(),
});

// fail2ban 0.11 and later keeps the bans still running in `bips`, one row per address and jail. Its
// purge empties `bans` by age (dbpurgeage) whatever the ban's length: a year-long ban leaves `bans`
// long before it ends, so `bips` is the one to read when it is there
const hasCurrentBans = (db: SqliteDb) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bips'").all().length > 0;

// jails: only those, kept before the cap so a busy jail hides no other
export const activeBans = (dbPath: string, jails?: readonly string[]) =>
  withDb(dbPath, (db) => {
    const now = Math.floor(Date.now() / 1000);
    const only = jails ? `AND jail IN (${jails.map(() => '?').join(', ')})` : '';
    const rows = db
      .prepare(`SELECT ${BAN_COLUMNS} FROM ${hasCurrentBans(db) ? 'bips' : 'bans'}
        WHERE (bantime = -1 OR timeofban + bantime > ?) ${only} ORDER BY timeofban DESC LIMIT ?`)
      .all(now, ...(jails ?? []), ACTIVE_BANS_MAX) as RawBan[];
    return rows.map(toBanRow);
  });

export const recentBans = (dbPath: string, limit: number) =>
  withDb(dbPath, (db) => {
    const rows = db.prepare(`SELECT ${BAN_COLUMNS} FROM bans ORDER BY timeofban DESC LIMIT ?`).all(limit) as RawBan[];
    return rows.map(toBanRow);
  });

// Every jail with bans, one index step each, so that its (jail, timeofban) index serves a read by time:
// fail2ban has none on the time alone, and this runs every minute on up to years of bans
const JAILS = `WITH RECURSIVE jail_names(name) AS (
    SELECT MIN(jail) FROM bans
    UNION ALL
    SELECT (SELECT MIN(jail) FROM bans WHERE jail > name) FROM jail_names WHERE name IS NOT NULL
  )`;

export const bansSince = (dbPath: string, since: number, limit: number, offset: number) =>
  withDb(dbPath, (db) => {
    const rows = db
      .prepare(
        `${JAILS} SELECT ${BAN_COLUMNS}, json_extract(data, '$.matches') AS matches FROM bans
          WHERE jail IN (SELECT name FROM jail_names) AND timeofban >= ? AND ip IS NOT NULL
          ORDER BY timeofban, rowid LIMIT ? OFFSET ?`,
      )
      .all(since, limit, offset) as (RawBan & { matches: string | null })[];
    // The lines stay here: only the site and path they name travel
    return rows.map(({ matches, ...ban }) => ({ ...ban, ...banTarget(matches) }));
  });

// Size, ban rows and the oldest one: is fail2ban keeping history, is BanviewR able to read it
export function databaseStats(dbPath: string) {
  try {
    return withDb(dbPath, (db) => {
      const row = db.prepare('SELECT COUNT(*) AS bans, MIN(timeofban) AS oldest FROM bans').get() as {
        bans: number;
        oldest: number | null;
      };
      return { readable: true, bytes: statSync(dbPath).size, bans: row.bans, oldestBan: row.oldest };
    });
  } catch {
    return { readable: false, bytes: null, bans: null, oldestBan: null };
  }
}
