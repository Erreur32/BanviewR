import type { SiteChecks, SiteChecksResult } from '../shared/siteChecks.ts';
import { isCloudflareProxy } from './allowlist.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';

// Reading the end of every log is too much for each refresh of a dashboard
const KEPT_MS = 10 * 60 * 1000;
type Run = { at: number; checks: Promise<SiteChecks> };
const kept = new WeakMap<Db, Map<number, Run>>();

function readSites(db: Db, hostId: number, host: Fail2banConnector) {
  const byHost = kept.get(db) ?? new Map<number, Run>();
  kept.set(db, byHost);
  const run = { at: Date.now(), checks: host.siteChecks() };
  byHost.set(hostId, run);
  // A failure is not kept: asked again next time
  run.checks.catch(() => {
    if (byHost.get(hostId) === run) byHost.delete(hostId);
  });
  return run.checks;
}

// The sites' logs as read in the last few minutes, or now
export function recentSiteChecks(db: Db, hostId: number, host: Fail2banConnector) {
  const last = kept.get(db)?.get(hostId);
  return last && Date.now() - last.at < KEPT_MS ? last.checks : readSites(db, hostId, host);
}

export const onCloudflare = <T extends { ip: string }>(bans: T[]) => bans.filter(({ ip }) => isCloudflareProxy(ip));

// The sites' logs as read on the instance's machine, and its jails banning Cloudflare itself
export async function siteChecksOf(db: Db, hostId: number, host: Fail2banConnector): Promise<SiteChecksResult> {
  const [checks, bans] = await Promise.all([readSites(db, hostId, host), host.activeBans()]);
  const byJail = new Map<string, number>();
  for (const { jail } of onCloudflare(bans)) byJail.set(jail, (byJail.get(jail) ?? 0) + 1);
  return { ...checks, cloudflareBans: [...byJail].map(([jail, count]) => ({ jail, bans: count })) };
}
