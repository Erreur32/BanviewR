import type { SiteChecksResult } from '../shared/siteChecks.ts';
import { isCloudflare } from './allowlist.ts';
import type { Fail2banConnector } from './connectors/connector.ts';

// The sites' logs as read on the instance's machine, and its jails banning Cloudflare itself
export async function siteChecksOf(host: Fail2banConnector): Promise<SiteChecksResult> {
  const [checks, bans] = await Promise.all([host.siteChecks(), host.activeBans()]);
  const byJail = new Map<string, number>();
  for (const { ip, jail } of bans) if (isCloudflare(ip)) byJail.set(jail, (byJail.get(jail) ?? 0) + 1);
  return { ...checks, cloudflareBans: [...byJail].map(([jail, count]) => ({ jail, bans: count })) };
}
