import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { GeoDbStatus } from '../shared/geoip.ts';
import { audited, type Caller } from './audit.ts';
import type { Db } from './db/index.ts';
import { settings } from './db/schema.ts';

// Monthly DB-IP updates, opt-in: off until an admin ticks the box, and the call carries no ban data

const AUTO_KEY = 'geoip.autoUpdate';
const SYSTEM: Caller = { principal: null, ip: 'system' };
const DAY_MS = 86400_000;
const FIRST_CHECK_MS = 10 * 60_000;
// DB-IP publishes once a month: a file this old has a newer one
const STALE_MS = 35 * DAY_MS;
// At most one try a week, whether it worked or not: DB-IP is never asked every day
const RETRY_MS = 7 * DAY_MS;

export const autoUpdateOn = (db: Db) =>
  db.select().from(settings).where(eq(settings.key, AUTO_KEY)).get()?.value === true;

export function setAutoUpdate(db: Db, on: boolean) {
  db.insert(settings)
    .values({ key: AUTO_KEY, value: on })
    .onConflictDoUpdate({ target: settings.key, set: { value: on } })
    .run();
}

// A file missing, or a DB-IP file over 35 days old. A file from elsewhere (MaxMind put there by
// hand) is never replaced.
export function updateDue(all: GeoDbStatus[], now = Date.now()) {
  // The city file only counts once an admin has it
  const databases = all.filter((db) => db.kind !== 'city' || db.loaded);
  if (databases.some((db) => db.loaded && db.type !== null && !db.type.startsWith('DBIP'))) return false;
  return databases.some((db) => !db.builtAt || now - new Date(db.builtAt).getTime() > STALE_MS);
}

let lastTry = 0;

export async function checkGeoIpUpdate(app: FastifyInstance, now = Date.now()) {
  if (!autoUpdateOn(app.db) || now - lastTry < RETRY_MS || !updateDue(app.geo.status(), now)) return false;
  lastTry = now;
  const entry = { action: 'geoip.download', target: 'download.db-ip.com', detail: 'automatic' };
  await audited(app.db, SYSTEM, entry, () => app.geo.download());
  return true;
}

export const resetGeoIpTries = () => {
  lastTry = 0;
};

export function startGeoIpUpdates(app: FastifyInstance) {
  const timers: NodeJS.Timeout[] = [];
  const check = () => {
    checkGeoIpUpdate(app).catch((err) => app.log.warn({ err }, 'GeoIP update failed, tried again in a week'));
  };
  app.addHook('onReady', async () => {
    const first = setTimeout(() => {
      check();
      const daily = setInterval(check, DAY_MS);
      daily.unref();
      timers.push(daily);
    }, FIRST_CHECK_MS);
    first.unref();
    timers.push(first);
  });
  app.addHook('onClose', async () => {
    for (const timer of timers) clearTimeout(timer);
  });
}
