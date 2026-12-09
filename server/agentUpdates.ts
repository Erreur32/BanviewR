// Central side: brings binary agents to this server's version, where an admin turned it on for the
// instance and the agent's machine allows it (AGENT_AUTO_UPDATE). Only the version is sent: the
// agent downloads that release itself and checks it. Looked at when an agent connects and every
// hour; after a failure, not again before COOLDOWN_MS.
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pkg from '../package.json' with { type: 'json' };
import { olderThan } from '../shared/agents.ts';
import { AppError } from './appError.ts';
import { agents } from './db/schema.ts';

const CHECK_MS = 60 * 60_000;
// Lets the lists and the first reads of a new connection go first
const AFTER_CONNECT_MS = 30_000;
const COOLDOWN_MS = 5 * 60_000;
// Download (about 120 MB) and check on the agent's side
const UPDATE_TIMEOUT_MS = 10 * 60_000;

const running = new Set<number>();

// force: the "Update now" button, without the instance's switch or the cooldown.
// null: nothing to do (not connected, not allowed there, already at this version, waiting).
export async function updateAgent(app: FastifyInstance, hostId: number, force = false, version = pkg.version) {
  const row = app.db.select().from(agents).where(eq(agents.hostId, hostId)).get();
  const presence = app.agents.online(hostId);
  if (!row || !presence) {
    if (force) throw new AppError('UNAVAILABLE', 'Agent not connected');
    return null;
  }
  if (!presence.autoUpdate) {
    if (force) throw new AppError('FORBIDDEN', 'AGENT_AUTO_UPDATE is off on the agent');
    return null;
  }
  if (!force && !row.autoUpdate) return null;
  const now = new Date();
  // After a failure, the next try waits: only the tries count, not the looks in between
  const waiting = row.updateError !== null && now.getTime() - (row.updateCheckedAt?.getTime() ?? 0) < COOLDOWN_MS;
  const behind = olderThan(presence.version, version);
  if ((behind && !force && waiting) || running.has(hostId)) return null;
  // Up to date (by hand too): an old failure no longer applies
  const looked = behind ? { updateCheckedAt: now } : { updateCheckedAt: now, updateError: null };
  app.db.update(agents).set(looked).where(eq(agents.hostId, hostId)).run();
  if (!behind) return null;
  running.add(hostId);
  try {
    const done = await app.agents.call(hostId, 'selfUpdate', [version], UPDATE_TIMEOUT_MS);
    app.db
      .update(agents)
      .set({ updatedAt: new Date(), updatedTo: done.to, updateError: null })
      .where(eq(agents.hostId, hostId))
      .run();
    app.log.info({ hostId, ...done }, 'Agent updated');
    return done;
  } catch (err) {
    const error = err instanceof Error ? err.message.slice(0, 500) : 'Update failed';
    app.db.update(agents).set({ updateError: error }).where(eq(agents.hostId, hostId)).run();
    app.log.warn({ hostId, err: error }, 'Agent update failed');
    if (force) throw err;
    return null;
  } finally {
    running.delete(hostId);
  }
}

export function startAgentUpdates(app: FastifyInstance) {
  const timers = new Set<NodeJS.Timeout>();
  const later = (fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timer.unref();
    timers.add(timer);
  };
  const round = () => {
    for (const row of app.db.select({ hostId: agents.hostId }).from(agents).where(eq(agents.autoUpdate, true)).all()) {
      void updateAgent(app, row.hostId);
    }
  };
  app.agents.onConnect((hostId) => later(() => void updateAgent(app, hostId), AFTER_CONNECT_MS));
  let interval: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    interval = setInterval(round, CHECK_MS);
    interval.unref();
  });
  app.addHook('onClose', async () => {
    clearInterval(interval);
    for (const timer of timers) clearTimeout(timer);
  });
}
