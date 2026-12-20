import { and, eq, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { banTarget, type IgnoreOverview, type JailSettingsChange, type Loglevel } from '../shared/fail2ban.ts';
import { audited, type Caller } from './audit.ts';
import { syncBans } from './banEvents.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { getHost } from './db/queries.ts';
import { timedUnbans } from './db/schema.ts';
import { AppError } from './errors.ts';
import { ipRange, overlaps } from './ipRange.ts';
import { callerLabel, changeBan } from './jailOps.ts';
import { notifyAction } from './notifications.ts';

// What the REST routes share for a jail's settings, unban all and bans of a chosen length

const SYSTEM: Caller = { principal: null, ip: 'system' };
const SWEEP_MS = 60_000;

// "bantime 3600, findtime 600, ignoreip +203.0.113.0/24 -198.51.100.7", for the audit log and notifications
function describe(change: JailSettingsChange) {
  const parts = (['bantime', 'findtime', 'maxretry', 'increment', 'factor', 'maxtime', 'usedns'] as const)
    .filter((key) => change[key] !== undefined)
    .map((key) => `${key} ${change[key]}`);
  const ips = [
    ...(change.ignoreipAdd ?? []).map((ip) => `+${ip}`),
    ...(change.ignoreipRemove ?? []).map((ip) => `-${ip}`),
  ];
  if (ips.length) parts.push(`ignoreip ${ips.join(' ')}`);
  return parts.join(', ');
}

export async function changeJailSettings(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  hostId: number,
  jail: string,
  change: JailSettingsChange,
  notify = true,
) {
  // An unknown jail answers NOT_FOUND here, before anything changes
  await host.jail(jail);
  const what = describe(change);
  const { persisted } = await audited(db, caller, { action: 'jail.settings', hostId, target: jail, detail: what }, () =>
    host.setJailSettings(jail, change, callerLabel(caller)),
  );
  if (notify) notifyAction(db, caller, { hostId, action: 'changed settings of', target: jail, jail: null });
  return { settings: await host.jailSettings(jail), persisted };
}

// fail2ban's log level: what lands in the log the Log page reads
export async function changeLoglevel(db: Db, caller: Caller, host: Fail2banConnector, hostId: number, level: Loglevel) {
  const { persisted } = await audited(db, caller, { action: 'fail2ban.loglevel', hostId, target: level }, () =>
    host.setLoglevel(level, callerLabel(caller)),
  );
  return { level: await host.loglevel(), persisted };
}

// Every address of the jail out at once; the bans are copied to the history first, as for one unban
export async function unbanAll(db: Db, caller: Caller, host: Fail2banConnector, hostId: number, jail: string) {
  const { bannedIps } = await host.jail(jail);
  if (bannedIps.length === 0) return 0;
  await syncBans(db, host, hostId).catch(() => 0);
  await audited(
    db,
    caller,
    { action: 'jail.unbanall', hostId, target: jail, detail: `${bannedIps.length} addresses` },
    () => host.unbanMany(jail, bannedIps, callerLabel(caller)),
  );
  db.delete(timedUnbans)
    .where(and(eq(timedUnbans.hostId, hostId), eq(timedUnbans.jail, jail)))
    .run();
  notifyAction(db, caller, { hostId, action: 'unbanned all', target: `${bannedIps.length} addresses`, jail });
  return bannedIps.length;
}

// The jail's bantime as fail2ban runs it, or from its files when the instance cannot say (agent)
async function jailBantime(host: Fail2banConnector, jail: string) {
  try {
    return (await host.jailSettings(jail)).bantime;
  } catch {
    return (await host.jailConfigs()).find((c) => c.name === jail)?.bantime ?? null;
  }
}

// fail2ban has no per-ban length: banned for the jail's bantime, then unbanned by BanviewR at the
// chosen time. Longer than the bantime cannot work this way: the manual blocklist does that.
export async function timedBan(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  { hostId, jail, target, duration }: { hostId: number; jail: string; target: string; duration: number },
  notify = true,
  // A batch reads it once for all its addresses
  reading = jailBantime(host, jail),
) {
  const bantime = await reading;
  if (bantime === null) throw new AppError('UNAVAILABLE', "The jail's bantime could not be read");
  if (bantime !== -1 && duration >= bantime) {
    throw new AppError(
      'VALIDATION',
      `Longer than the jail's bantime (${bantime} s): use a longer bantime, or the manual blocklist with an expiry`,
    );
  }
  await changeBan(db, caller, host, 'ban', { hostId, jail, target }, notify);
  db.insert(timedUnbans)
    .values({
      hostId,
      jail,
      target,
      unbanAt: new Date(Date.now() + duration * 1000),
      createdBy: caller.principal?.name ?? 'system',
    })
    .run();
}

// Several addresses into one jail, one by one: each checked and audited like a single ban, a refused
// one does not stop the others. One notification for the batch.
export async function banMany(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  { hostId, jail, targets, duration }: { hostId: number; jail: string; targets: string[]; duration?: number },
) {
  let banned = 0;
  const failed: { target: string; error: string }[] = [];
  let bantime: ReturnType<typeof jailBantime> | undefined;
  const banOne = async (target: string) => {
    const valid = banTarget.safeParse(target);
    try {
      if (!valid.success) throw new AppError('VALIDATION', valid.error.issues[0]?.message ?? 'Invalid address');
      if (duration) {
        bantime ??= jailBantime(host, jail);
        await timedBan(db, caller, host, { hostId, jail, target, duration }, false, bantime);
      } else await changeBan(db, caller, host, 'ban', { hostId, jail, target }, false);
      banned++;
    } catch (err) {
      failed.push({ target, error: err instanceof AppError ? err.message : 'Failed' });
    }
  };
  // One after the other: up to 500 at once would flood fail2ban (or the agent) and mix the audit order
  await [...new Set(targets)].reduce((previous, target) => previous.then(() => banOne(target)), Promise.resolve());
  if (banned) notifyAction(db, caller, { hostId, action: 'ban', target: `${banned} addresses`, jail });
  return { banned, failed };
}

// Unbans what is due. An instance that does not answer keeps its rows for the next round;
// a jail that is gone drops them.
export async function endTimedBans(app: FastifyInstance) {
  const due = app.db.select().from(timedUnbans).where(lte(timedUnbans.unbanAt, new Date())).all();
  for (const row of due) {
    try {
      const host = app.connect(getHost(app.db, row.hostId));
      await changeBan(app.db, SYSTEM, host, 'unban', { hostId: row.hostId, jail: row.jail, target: row.target });
    } catch (err) {
      if (!(err instanceof AppError && err.code === 'NOT_FOUND')) {
        app.log.warn({ err, jail: row.jail }, 'Timed unban failed, tried again next round');
        continue;
      }
    }
    app.db.delete(timedUnbans).where(eq(timedUnbans.id, row.id)).run();
  }
}

export function startTimedUnbans(app: FastifyInstance) {
  if (app.readOnly) return;
  let timer: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    timer = setInterval(() => {
      endTimedBans(app).catch((err) => app.log.warn({ err }, 'Timed unbans failed'));
    }, SWEEP_MS);
    timer.unref();
  });
  app.addHook('onClose', async () => clearInterval(timer));
}

// One read per running jail; entries sorted, each with the jails ignoring it
export async function ignoreOverview(host: Fail2banConnector, callerIp: string): Promise<IgnoreOverview> {
  const jails = (await host.listJails()).map((j) => j.name).sort((a, b) => a.localeCompare(b));
  const settings = await Promise.all(jails.map((jail) => host.jailSettings(jail)));
  const byEntry = new Map<string, string[]>();
  jails.forEach((jail, i) => {
    for (const entry of settings[i]?.ignoreip ?? []) byEntry.set(entry, [...(byEntry.get(entry) ?? []), jail]);
  });
  const caller = ipRange(callerIp);
  const coveredBy = [...byEntry.keys()].filter((entry) => {
    const range = ipRange(entry);
    return caller !== null && range !== null && overlaps(range, caller);
  });
  return {
    jails,
    entries: [...byEntry]
      .map(([entry, on]) => ({ entry, jails: on }))
      .sort((a, b) => b.jails.length - a.jails.length || (a.entry < b.entry ? -1 : 1)),
    you: { ip: callerIp, coveredBy },
  };
}
