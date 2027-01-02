import { and, eq, isNull } from 'drizzle-orm';
import type { AlertRow } from '../shared/alerts.ts';
import type { Db } from './db/index.ts';
import { alertSince } from './db/schema.ts';

// Warnings are worked out at each read and kept nowhere: only the date each one appeared is. Gone for
// less than this is the same warning (a restart, a machine slow to answer once). One date per kind and
// instance: a second blocklist that fails shares the date of the first
const SAME_MS = 60 * 60_000;

export type FoundAlert = Omit<AlertRow, 'since' | 'path'>;
const keyOf = (kind: string, hostId: number | null) => `${kind} ${hostId ?? 0}`;

// covers: whether this read would have found that warning, were it there. What it did not look at stays.
export function datedAlerts(
  db: Db,
  found: FoundAlert[],
  covers: (kind: string, hostId: number | null) => boolean,
  now = new Date(),
) {
  return db.transaction((tx) => {
    const known = new Map(
      tx
        .select()
        .from(alertSince)
        .all()
        .map((r) => [keyOf(r.kind, r.hostId), r]),
    );
    const here = new Set(found.map((a) => keyOf(a.kind, a.hostId)));
    for (const row of known.values()) {
      if (row.goneAt || here.has(keyOf(row.kind, row.hostId)) || !covers(row.kind, row.hostId || null)) continue;
      tx.update(alertSince)
        .set({ goneAt: now })
        .where(and(eq(alertSince.kind, row.kind), eq(alertSince.hostId, row.hostId), isNull(alertSince.goneAt)))
        .run();
    }
    return found.map((alert) => {
      const key = keyOf(alert.kind, alert.hostId);
      const row = known.get(key);
      if (row && !row.goneAt) return { ...alert, since: row.since.toISOString() };
      const same = row?.goneAt && now.getTime() - row.goneAt.getTime() < SAME_MS;
      const entry = { kind: alert.kind, hostId: alert.hostId ?? 0, since: same ? row.since : now, goneAt: null };
      tx.insert(alertSince)
        .values(entry)
        .onConflictDoUpdate({ target: [alertSince.kind, alertSince.hostId], set: entry })
        .run();
      known.set(key, entry);
      return { ...alert, since: entry.since.toISOString() };
    });
  });
}
