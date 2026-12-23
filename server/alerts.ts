import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pkg from '../package.json' with { type: 'json' };
import { olderThan } from '../shared/agents.ts';
import { ALERT_LEVELS, type AlertRow, type AlertsResult } from '../shared/alerts.ts';
import { agents, blocklists, cloudflareTargets, type hosts, jailHealth, webhooks } from './db/schema.ts';
import { lastFirewallIssues, storedAlignment } from './firewallWatch.ts';
import { onCloudflare, recentSiteChecks } from './siteChecks.ts';

type Host = typeof hosts.$inferSelect;
const SHOWN = 5;

function row(
  kind: AlertRow['kind'],
  level: AlertRow['level'],
  hostId: number | null,
  names: string[],
  ips: string[] = [],
  count = names.length,
): AlertRow[] {
  if (count === 0) return [];
  return [{ kind, level, hostId, count, names: names.slice(0, SHOWN), ips: ips.slice(0, SHOWN) }];
}

// Kept by the background checks: no fail2ban asked
function storedAlerts(app: FastifyInstance, ids: number[]): AlertRow[] {
  const { db } = app;
  const health = db.select().from(jailHealth).where(inArray(jailHealth.hostId, ids)).all();
  const failed = db
    .select()
    .from(blocklists)
    .where(and(inArray(blocklists.hostId, ids), eq(blocklists.enabled, true), ne(blocklists.lastError, '')))
    .all();
  const linked = db
    .select()
    .from(agents)
    .where(and(inArray(agents.hostId, ids), isNotNull(agents.secretHash)))
    .all()
    .filter((a) => a.revokedAt === null);

  return [
    ...health.flatMap(({ hostId, issues }) => {
      // "blind:sshd", "stale:/etc/fail2ban/filter.d/sshd.conf": of a path, the file's name is enough
      const after = (issue: string) => issue.slice(issue.indexOf(':') + 1);
      const stale = issues.filter((i) => i.startsWith('stale:'));
      const unreadable = issues.filter((i) => i.startsWith('noSource:'));
      const blind = issues.filter((i) => !stale.includes(i) && !unreadable.includes(i));
      return [
        ...row('jailsBlind', 'danger', hostId, blind.map(after)),
        ...row('jailsUnreadable', 'warn', hostId, unreadable.map(after)),
        ...row(
          'filtersStale',
          'warn',
          hostId,
          stale.map((i) => after(i).split('/').at(-1) ?? ''),
        ),
      ];
    }),
    ...ids.flatMap((id) => {
      const issues = lastFirewallIssues(app, id);
      const jails = [...new Set(issues.flatMap((i) => i.jail ?? i.target ?? []))];
      return [
        ...row('firewall', 'danger', id, jails, [], issues.length),
        ...row('firewallAlign', 'warn', id, storedAlignment(app, id)?.kinds ?? []),
      ];
    }),
    ...failed.flatMap((b) => row('blocklist', 'warn', b.hostId, [b.name])),
    ...linked.flatMap((a) => {
      const version = app.agents.online(a.hostId)?.version ?? a.version;
      if (a.updateError) return row('agentUpdate', 'warn', a.hostId, [version ?? '?']);
      return version && olderThan(version, pkg.version) ? row('agentOutdated', 'info', a.hostId, [version]) : [];
    }),
  ];
}

// Settings of BanviewR itself, only shown to admins on their own pages
function adminAlerts(app: FastifyInstance): AlertRow[] {
  const targets = app.db.select().from(cloudflareTargets).where(eq(cloudflareTargets.enabled, true)).all();
  const channels = app.db
    .select({ name: webhooks.name })
    .from(webhooks)
    .where(and(eq(webhooks.enabled, true), ne(webhooks.lastError, '')))
    .all();
  const inState = (state: string) => targets.filter((t) => t.state === state).map((t) => t.name);
  return [
    ...row('cloudflareError', 'danger', null, inState('error')),
    ...row('cloudflareHeld', 'warn', null, inState('held')),
    ...row('cloudflareFull', 'warn', null, inState('full')),
    ...row(
      'cloudflareCapped',
      'warn',
      null,
      targets.filter((t) => t.cappedHosts.length > 0).map((t) => t.name),
    ),
    ...row(
      'notification',
      'warn',
      null,
      channels.map((c) => c.name),
    ),
    ...row(
      'geoip',
      'warn',
      null,
      app.geo
        .status()
        .filter((d) => d.error)
        .map((d) => d.kind),
    ),
  ];
}

// null: this instance's fail2ban did not answer
async function cloudflareBans(app: FastifyInstance, host: Host): Promise<AlertRow[] | null> {
  try {
    const bans = onCloudflare(await app.connect(host).activeBans());
    const ips = [...new Set(bans.map((b) => b.ip))];
    return row('cloudflareBanned', 'danger', host.id, [...new Set(bans.map((b) => b.jail))], ips, ips.length);
  } catch {
    return null;
  }
}

async function maskedSites(app: FastifyInstance, host: Host): Promise<AlertRow[]> {
  try {
    const { sites } = await recentSiteChecks(app.db, host.id, app.connect(host));
    const wrong = sites.filter((s) => s.state === 'masked' || s.state === 'partial');
    const level = wrong.some((s) => s.state === 'masked') ? 'danger' : 'warn';
    return row(
      'sitesMasked',
      level,
      host.id,
      wrong.map((s) => s.site),
    );
  } catch {
    // Offline, or an agent too old for this check: its own alert says so
    return [];
  }
}

export async function readAlerts(app: FastifyInstance, list: Host[], admin: boolean): Promise<AlertsResult> {
  const [bans, sites] = await Promise.all([
    Promise.all(list.map((h) => cloudflareBans(app, h))),
    // The sites' names come from an admin page
    admin ? Promise.all(list.map((h) => maskedSites(app, h))) : [],
  ]);
  const alerts = [
    ...bans.flatMap((b) => b ?? []),
    ...sites.flat(),
    ...storedAlerts(
      app,
      list.map((h) => h.id),
    ),
    ...(admin ? adminAlerts(app) : []),
  ];
  alerts.sort((a, b) => ALERT_LEVELS.indexOf(a.level) - ALERT_LEVELS.indexOf(b.level));
  return {
    alerts,
    unchecked: list.filter((_, i) => bans[i] === null).map((h) => h.id),
  };
}
