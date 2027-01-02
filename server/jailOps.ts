import { BlockList, isIP } from 'node:net';
import { and, eq, gt } from 'drizzle-orm';
import { AGENT_BY_MAX } from '../shared/agents.ts';
import type { JailAction } from '../shared/fail2ban.ts';
import { audited, type Caller, recordAudit } from './audit.ts';
import { syncBans } from './banEvents.ts';
import { PRIVATE_RANGES } from './blocklistGuards.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { sessions, timedUnbans } from './db/schema.ts';
import { AppError } from './errors.ts';
import { ipRange, isWide } from './ipRange.ts';
import { notifyAction } from './notifications.ts';

// What the REST routes and the MCP tools share, so both apply the same rules

const idleJail = (name: string) => ({
  name,
  currentlyFailed: 0,
  totalFailed: 0,
  currentlyBanned: 0,
  totalBanned: 0,
  bannedIps: [],
  fileList: '',
});

export async function listJailRows(host: Fail2banConnector) {
  const [running, configs] = await Promise.all([host.listJails(), host.jailConfigs()]);
  const configOf = (name: string) => configs.find((c) => c.name === name) ?? null;
  const stopped = configs.filter((c) => c.enabled && !running.some((j) => j.name === c.name));
  return [
    ...running.map((jail) => ({ ...jail, running: true, config: configOf(jail.name) })),
    ...stopped.map((config) => ({ ...idleJail(config.name), running: false, config })),
  ];
}

const family = (ip: string) => (isIP(ip) === 6 ? 'ipv6' : 'ipv4');

// BlockList also matches IPv4 rules against IPv4-mapped IPv6 clients
export function covers(target: string, ip: string) {
  const [address = '', prefix] = target.split('/');
  const list = new BlockList();
  if (prefix) list.addSubnet(address, Number(prefix), family(address));
  else list.addAddress(address, family(address));
  return list.check(ip, family(ip));
}

type BanChange = { hostId: number; jail: string; target: string };

// Addresses users are signed in from right now
export const signedInIps = (db: Db) =>
  db
    .selectDistinct({ ip: sessions.ip })
    .from(sessions)
    .where(gt(sessions.expiresAt, new Date()))
    .all()
    .map((s) => s.ip);

// Two networks overlap when one holds the start of the other
const overlaps = (a: string, b: string) => covers(a, b.split('/')[0] ?? '') || covers(b, a.split('/')[0] ?? '');

// Extra rules for bans no person clicked (an API token, an AI). Refusals are audited: they may be the
// trace of a stolen token or of a prompt injection.
export function checkAgentBan(db: Db, caller: Caller, { hostId, jail, target }: BanChange) {
  let reason: string | undefined;
  const range = ipRange(target);
  if (PRIVATE_RANGES.some((range) => overlaps(target, range))) {
    reason = 'API tokens and agents cannot ban private, local or link-local addresses';
  } else if (!range || isWide(range)) {
    reason = 'API tokens and agents cannot ban networks wider than /16 (IPv4) or /32 (IPv6)';
  } else if (signedInIps(db).some((ip) => covers(target, ip))) {
    reason = 'A user is signed in from this address';
  }
  if (!reason) return;
  recordAudit(db, caller, { action: 'jail.ban', ok: false, hostId, target, detail: `${jail}: refused, ${reason}` });
  throw new AppError('FORBIDDEN', reason);
}

// Who asked, as an agent writes it in its machine's log: the central's audit log has the full entry
export const callerLabel = ({ principal: p, ip }: Caller) =>
  `${p ? `${p.kind} ${p.name}` : 'system'} from ${ip}`.slice(0, AGENT_BY_MAX);

export async function changeBan(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  verb: 'ban' | 'unban',
  { hostId, jail, target }: BanChange,
  // A batch says it once at the end, not once per address
  notify = true,
) {
  // Whoever bans their own address loses the UI and has to fix it from the machine
  if (verb === 'ban' && covers(target, caller.ip)) throw new AppError('CONFLICT', 'This would ban your own address');
  // A token could otherwise cut off the LAN, the reverse proxy or the admins, over REST as over MCP
  if (verb === 'ban' && caller.principal?.kind === 'token') checkAgentBan(db, caller, { hostId, jail, target });
  // fail2ban deletes the bans of an address from its database when it is unbanned: copy them first, or a ban
  // younger than one sync round never reaches the history. A failed copy must not block the unban.
  if (verb === 'unban') await syncBans(db, host, hostId).catch(() => 0);
  await audited(db, caller, { action: `jail.${verb}`, hostId, target, detail: jail }, () =>
    host[verb](jail, target, callerLabel(caller)),
  );
  // An unban before the end of a ban of chosen length: nothing left to unban later
  if (verb === 'unban') {
    db.delete(timedUnbans)
      .where(and(eq(timedUnbans.hostId, hostId), eq(timedUnbans.jail, jail), eq(timedUnbans.target, target)))
      .run();
  }
  if (notify) notifyAction(db, caller, { hostId, action: verb, target, jail });
}

export async function runJailAction(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  { hostId, jail, action }: { hostId: number; jail: string; action: JailAction },
) {
  await audited(db, caller, { action: `jail.${action}`, hostId, target: jail }, () =>
    host.jailAction(jail, action, callerLabel(caller)),
  );
  notifyAction(db, caller, { hostId, action, target: jail, jail: null });
}
