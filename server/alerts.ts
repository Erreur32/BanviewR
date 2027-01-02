import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pkg from '../package.json' with { type: 'json' };
import { olderThan } from '../shared/agents.ts';
import { ALERT_LEVELS, type AlertRow, type AlertsResult, alertPath } from '../shared/alerts.ts';
import type { MachineFacts } from '../shared/diagnostics.ts';
import { datedAlerts, type FoundAlert } from './alertSince.ts';
import type { Principal } from './auth/access.ts';
import { waitsForLong } from './cloudflareSync.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { agents, blocklists, cloudflareTargets, type hosts, jailHealth, webhooks } from './db/schema.ts';
import { diagnose } from './diagnostics.ts';
import { lastAudit, storedAlignment } from './firewallWatch.ts';
import { listJailRows } from './jailOps.ts';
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
): FoundAlert[] {
  if (count === 0) return [];
  return [{ kind, level, hostId, count, names: names.slice(0, SHOWN), ips: ips.slice(0, SHOWN) }];
}

// Kept by the background checks: no fail2ban asked
function storedAlerts(app: FastifyInstance, ids: number[]): FoundAlert[] {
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
      const audit = lastAudit(app, id);
      const issues = audit?.critical ?? [];
      const jails = [...new Set(issues.flatMap((i) => i.jail ?? i.target ?? []))];
      return [
        ...row('firewall', 'danger', id, jails, [], issues.length),
        ...(audit?.unread
          ? row('firewallUnread', 'warn', id, audit.unchecked, [], Math.max(1, audit.unchecked.length))
          : []),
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
function adminAlerts(app: FastifyInstance): FoundAlert[] {
  const targets = app.db.select().from(cloudflareTargets).where(eq(cloudflareTargets.enabled, true)).all();
  const channels = app.db
    .select({ name: webhooks.name })
    .from(webhooks)
    .where(and(eq(webhooks.enabled, true), ne(webhooks.lastError, '')))
    .all();
  const inState = (state: string) => targets.filter((t) => t.state === state).map((t) => t.name);
  return [
    ...row('cloudflareError', 'danger', null, inState('error')),
    ...row(
      'cloudflareWaiting',
      'warn',
      null,
      targets.filter((t) => t.state === 'waiting' && waitsForLong(t.id)).map((t) => t.name),
    ),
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
    // Never installed: countries and the map stay empty
    ...(app.geo.status().some((d) => d.loaded || d.error) ? [] : row('geoipMissing', 'info', null, [], [], 1)),
  ];
}

// null: this instance's fail2ban did not answer
async function cloudflareBans(app: FastifyInstance, host: Host): Promise<FoundAlert[] | null> {
  try {
    const bans = onCloudflare(await app.connect(host).activeBans());
    const ips = [...new Set(bans.map((b) => b.ip))];
    return row('cloudflareBanned', 'danger', host.id, [...new Set(bans.map((b) => b.jail))], ips, ips.length);
  } catch {
    return null;
  }
}

async function maskedSites(app: FastifyInstance, host: Host): Promise<FoundAlert[]> {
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

// The facts of each machine, kept a few minutes: the dashboard asks for its alerts every minute
const FACTS_MS = 5 * 60_000;
const facts = new WeakMap<Db, Map<number, { at: number; facts: Promise<MachineFacts> }>>();
function recentFacts(db: Db, hostId: number, connector: Fail2banConnector) {
  const byHost = facts.get(db) ?? new Map<number, { at: number; facts: Promise<MachineFacts> }>();
  facts.set(db, byHost);
  const last = byHost.get(hostId);
  if (last && Date.now() - last.at < FACTS_MS) return last.facts;
  const run = { at: Date.now(), facts: connector.machineFacts() };
  byHost.set(hostId, run);
  // A failure is not kept: asked again next time
  run.facts.catch(() => {
    if (byHost.get(hostId) === run) byHost.delete(hostId);
  });
  return run.facts;
}

// The diagnostics worth a warning; the others (socket, firewall) have their own alert
const FROM_CHECK = {
  database: 'f2bDatabase',
  log: 'f2bLog',
  recidive: 'recidiveBlind',
  purge: 'historyShort',
} as const;

async function machineAlerts(app: FastifyInstance, host: Host): Promise<FoundAlert[]> {
  const connector = app.connect(host);
  const jails = await listJailRows(connector).catch(() => null);
  // Not answering, or an agent too old: said elsewhere
  if (!jails) return [];
  const stopped = row(
    'jailsStopped',
    'warn',
    host.id,
    jails.filter((j) => !j.running).map((j) => j.name),
  );
  const known = await recentFacts(app.db, host.id, connector).catch(() => null);
  if (!known) return stopped;
  const checks = diagnose({
    status: { reachable: true, version: null, error: null },
    jails: jails.filter((j) => j.running).map((j) => j.name),
    facts: known,
    factsError: null,
    firewall: null,
  });
  const found = checks.flatMap(({ id, status }) => {
    if (!(id in FROM_CHECK) || (status !== 'warn' && status !== 'fail')) return [];
    const kind = FROM_CHECK[id as keyof typeof FROM_CHECK];
    return row(kind, status === 'fail' ? 'danger' : 'warn', host.id, [], [], 1);
  });
  return [...found, ...stopped];
}

// Cloudflare and the notifications belong to signed-in admins, tokens are refused there too
export const alertRights = (p: Principal | null) => ({
  admin: p?.kind === 'user' && p.role === 'admin',
  wholeView: p !== null && p.hostIds === null,
});

// A machine that did not answer gives no warning of its own: what was known of it keeps its date
export async function readAlerts(
  app: FastifyInstance,
  list: Host[],
  // wholeView: may know that BanviewR's own settings have warnings, without reading them
  { admin, wholeView }: { admin: boolean; wholeView: boolean },
): Promise<AlertsResult> {
  const [bans, machines, sites] = await Promise.all([
    // One entry per instance, in the order of the list
    Promise.all(list.map((h) => cloudflareBans(app, h))),
    Promise.all(list.map((h) => machineAlerts(app, h))),
    // The sites' names come from an admin page
    admin ? Promise.all(list.map((h) => maskedSites(app, h))) : [],
  ]);
  const ids = list.map((h) => h.id);
  const own = admin || wholeView ? adminAlerts(app) : [];
  const found = [
    ...bans.flatMap((b) => b ?? []),
    ...machines.flat(),
    ...sites.flat(),
    ...storedAlerts(app, ids),
    ...(admin ? own : []),
  ];
  found.sort((a, b) => ALERT_LEVELS.indexOf(a.level) - ALERT_LEVELS.indexOf(b.level));
  const unchecked = ids.filter((_, i) => bans[i] === null);
  const dated = datedAlerts(app.db, found, (kind, hostId) => {
    if (hostId === null) return admin;
    return ids.includes(hostId) && !unchecked.includes(hostId) && (kind !== 'sitesMasked' || admin);
  });
  return {
    alerts: dated.map((a) => ({ ...a, path: alertPath(a.kind, a.hostId) })),
    unchecked,
    reserved: admin ? 0 : own.length,
  };
}
