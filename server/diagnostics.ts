import type { DiagnosticCheck, DiagnosticResult, MachineFacts } from '../shared/diagnostics.ts';
import type { HostStatus } from '../shared/hosts.ts';
import type { Fail2banConnector, FirewallDump } from './connectors/connector.ts';
import { AppError } from './errors.ts';

const DAY = 86_400;
// bantime.increment looks back through the database: shorter than a week, repeat offenders are forgotten
const INCREMENT_PURGE_MIN = 7 * DAY;
// Sizes in MB, one decimal
const mb = (bytes: number | null) => Math.round(((bytes ?? 0) / (1024 * 1024)) * 10) / 10;

type Gathered = {
  status: HostStatus;
  jails: string[] | null;
  facts: MachineFacts | null;
  // Why the facts are missing (an old agent, fail2ban down), shown as is
  factsError: string | null;
  firewall: FirewallDump | null;
};

const check = (
  id: DiagnosticCheck['id'],
  status: DiagnosticCheck['status'],
  variant: string,
  params: DiagnosticCheck['params'] = {},
): DiagnosticCheck => ({ id, status, variant, params });

function databaseCheck(facts: MachineFacts, now: number) {
  const { db, dbFile } = facts;
  if (dbFile === ':memory:') return check('database', 'warn', 'memory');
  if (!db.readable) return check('database', 'fail', 'unreadable', { path: dbFile ?? '' });
  const days = db.oldestBan === null ? 0 : Math.floor((now - db.oldestBan) / DAY);
  return check('database', 'ok', 'readable', {
    bans: db.bans ?? 0,
    size: mb(db.bytes),
    days,
  });
}

function purgeCheck(facts: MachineFacts) {
  if (facts.dbPurgeAge === null) return null;
  const days = Math.round((facts.dbPurgeAge / DAY) * 10) / 10;
  const increments = Object.values(facts.increment).some(Boolean);
  if (increments && facts.dbPurgeAge < INCREMENT_PURGE_MIN) return check('purge', 'warn', 'short', { days });
  return check('purge', 'ok', 'kept', { days });
}

function logCheck(facts: MachineFacts) {
  const target = facts.logTarget;
  if (target === null) return null;
  if (!target.startsWith('/')) return check('log', 'info', 'notFile', { target });
  if (!facts.log.readable) return check('log', 'warn', 'unreadable', { path: target });
  // A container without the host's /var/log sees its own empty file at that path
  if (!facts.log.bytes) return check('log', 'warn', 'empty', { path: target });
  return check('log', 'ok', 'readable', { path: target, size: mb(facts.log.bytes) });
}

function incrementCheck(facts: MachineFacts) {
  const known = Object.entries(facts.increment).filter(([, on]) => on !== null);
  if (known.length === 0) return null;
  const off = known.filter(([, on]) => !on).map(([jail]) => jail);
  if (off.length === 0) return check('increment', 'ok', 'on');
  return check('increment', 'info', 'off', { jails: off.join(', '), count: off.length });
}

function recidiveCheck(jails: string[], facts: MachineFacts | null) {
  if (!jails.includes('recidive')) return check('recidive', 'info', 'missing');
  // recidive reads fail2ban's own log: without one in a file it never sees a ban
  if (facts?.logTarget && !facts.logTarget.startsWith('/')) return check('recidive', 'warn', 'noLog');
  return check('recidive', 'ok', 'on');
}

function firewallCheck(dump: FirewallDump) {
  const tools = (['iptables', 'ipset', 'nft'] as const).filter((tool) => dump[tool] !== null);
  if (tools.length === 0) return check('firewall', 'warn', 'none');
  return check('firewall', 'ok', 'readable', { tools: tools.join(', ') });
}

// Checks from what could be read: anything missing says why instead of hiding the rest
export function diagnose(gathered: Gathered, now = Math.floor(Date.now() / 1000)): DiagnosticCheck[] {
  const { status, jails, facts, factsError, firewall } = gathered;
  const checks: (DiagnosticCheck | null)[] = [
    status.reachable
      ? check('socket', 'ok', 'reachable', { version: status.version ?? '?' })
      : check('socket', 'fail', status.error ?? 'UNREACHABLE'),
  ];
  if (facts) {
    checks.push(databaseCheck(facts, now), purgeCheck(facts), logCheck(facts), incrementCheck(facts));
  } else if (factsError) {
    checks.push(check('database', 'info', 'noFacts', { error: factsError }));
  }
  if (jails) checks.push(recidiveCheck(jails, facts));
  if (firewall) checks.push(firewallCheck(firewall));
  return checks.filter((c): c is DiagnosticCheck => c !== null);
}

// Our own errors say what to do (update the agent); anything else stays in the log
const errorOf = (err: unknown) => (err instanceof AppError ? err.message : 'Not readable');

export async function runDiagnostics(connector: Fail2banConnector, agent: boolean): Promise<DiagnosticResult> {
  const status = await connector.status();
  const [jails, facts, firewall] = await Promise.all([
    status.reachable
      ? connector
          .listJails()
          .then((list) => list.map((j) => j.name))
          .catch(() => null)
      : Promise.resolve(null),
    status.reachable
      ? connector.machineFacts().then(
          (value) => ({ value, error: null }),
          (err: unknown) => ({ value: null, error: errorOf(err) }),
        )
      : Promise.resolve({ value: null, error: null }),
    connector.firewall().catch(() => null),
  ]);
  return {
    agent,
    checks: diagnose({ status, jails, facts: facts.value, factsError: facts.error, firewall }),
  };
}
