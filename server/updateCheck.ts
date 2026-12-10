import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pkg from '../package.json' with { type: 'json' };
import { isNewer, parseVersion, type UpdateStatus } from '../shared/updates.ts';
import type { Db } from './db/index.ts';
import { settings } from './db/schema.ts';

// Opt-in: off until an admin turns it on. When on, one GET to GitHub's public API every 12 hours
// (and when an admin asks), with no data from BanviewR: GitHub only sees the server's address.

const KEY = 'updates.check';
export const LATEST_URL = 'https://api.github.com/repos/Erreur32/BanviewR/releases/latest';
const RELEASE_URL = 'https://github.com/Erreur32/BanviewR/releases/tag/';
const EVERY_MS = 12 * 3600_000;
const FIRST_MS = 2 * 60_000;
const TIMEOUT_MS = 10_000;

let last: { latest: string | null; checkedAt: Date | null; error: string | null } = {
  latest: null,
  checkedAt: null,
  error: null,
};

export const updateCheckOn = (db: Db) => db.select().from(settings).where(eq(settings.key, KEY)).get()?.value === true;

export function setUpdateCheck(db: Db, on: boolean) {
  db.insert(settings)
    .values({ key: KEY, value: on })
    .onConflictDoUpdate({ target: settings.key, set: { value: on } })
    .run();
}

export function updateStatus(db: Db): UpdateStatus {
  const enabled = updateCheckOn(db);
  const latest = enabled ? last.latest : null;
  return {
    enabled,
    current: pkg.version,
    latest,
    url: latest ? `${RELEASE_URL}v${latest}` : null,
    newer: latest !== null && isNewer(latest, pkg.version),
    checkedAt: enabled ? (last.checkedAt?.toISOString() ?? null) : null,
    error: enabled ? last.error : null,
  };
}

export async function checkLatest(fetcher: typeof fetch = fetch) {
  const checkedAt = new Date();
  try {
    const res = await fetcher(LATEST_URL, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'BanviewR' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tag = String(((await res.json()) as { tag_name?: unknown }).tag_name ?? '');
    const version = parseVersion(tag);
    if (!version) throw new Error('Unexpected answer');
    last = { latest: version.join('.'), checkedAt, error: null };
  } catch (err) {
    const message = err instanceof Error && err.name === 'TimeoutError' ? 'Timeout' : (err as Error).message;
    // A failed check keeps the version seen before
    last = { ...last, checkedAt, error: message.slice(0, 120) };
  }
}

export const resetUpdateCheck = () => {
  last = { latest: null, checkedAt: null, error: null };
};

export function startUpdateChecks(app: FastifyInstance) {
  const timers: NodeJS.Timeout[] = [];
  const check = () => {
    if (updateCheckOn(app.db)) void checkLatest();
  };
  app.addHook('onReady', (done) => {
    const first = setTimeout(check, FIRST_MS);
    const every = setInterval(check, EVERY_MS);
    first.unref();
    every.unref();
    timers.push(first, every);
    done();
  });
  app.addHook('onClose', (_instance, done) => {
    for (const timer of timers) clearTimeout(timer);
    done();
  });
}
