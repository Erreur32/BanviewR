// Dev only: a copy of a real ban history for the test server (DEMO_HISTORY, a private file never
// committed), and the notes written there, kept between starts (DEMO_NOTES).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { RawBan } from '../server/connectors/sqliteReader.ts';
import type { Db } from '../server/db/index.ts';

type Row = [number, string, string, number, number, number, string | null, string | null];

// Machine name -> its bans, oldest first. Moved in time so that the newest is from now: the last 24
// hours and the running bans are never empty, however old the copy
export function readHistory(file: string | undefined): Map<string, RawBan[]> {
  const byName = new Map<string, RawBan[]>();
  if (!file || !existsSync(file)) return byName;
  const copy: { hosts: { id: number; name: string }[]; bans: Row[] } = JSON.parse(readFileSync(file, 'utf8'));
  const today = Math.floor(Date.now() / 1000);
  const shift = today - (copy.bans.at(-1)?.[3] ?? today);
  for (const { id, name } of copy.hosts) {
    const own = copy.bans.filter((b) => b[0] === id);
    byName.set(
      name,
      own.map(([, jail, ip, at, bantime, failures, domain, path]) => ({
        jail,
        ip,
        timeofban: at + shift,
        bantime,
        failures,
        domain: domain ?? '',
        path: path ?? '',
      })),
    );
  }
  return byName;
}

const NOTE_TABLES = ['ip_tags', 'ip_notes', 'ip_note_tags'];

// Puts back the notes of the last start, then writes them as they change. false: none kept yet
export function keepNotes(db: Db, file: string): boolean {
  const sqlite = db.$client;
  const kept = existsSync(file);
  const saved: Record<string, Record<string, unknown>[]> = kept ? JSON.parse(readFileSync(file, 'utf8')) : {};
  for (const table of NOTE_TABLES) {
    for (const row of saved[table] ?? []) {
      const keys = Object.keys(row);
      const values = keys.map((k) => `@${k}`).join(', ');
      sqlite.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${values})`).run(row);
    }
  }
  let written = '';
  setInterval(() => {
    const rows = NOTE_TABLES.map((table) => [table, sqlite.prepare(`SELECT * FROM ${table}`).all()]);
    const text = JSON.stringify(Object.fromEntries(rows));
    if (text === written) return;
    writeFileSync(file, text, { mode: 0o600 });
    written = text;
  }, 2000);
  return kept;
}
