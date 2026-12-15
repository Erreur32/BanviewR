import { and, count, desc, eq, lt } from 'drizzle-orm';
import type { ApprovalRow } from '../shared/approvals.ts';
import type { JailAction } from '../shared/fail2ban.ts';
import { type Caller, recordAudit } from './audit.ts';
import { canAccessHost, type Principal } from './auth/access.ts';
import type { ConnectorFactory } from './connectors/connector.ts';
import { toIso } from './dates.ts';
import type { Db } from './db/index.ts';
import { getHost } from './db/queries.ts';
import { approvals, hosts } from './db/schema.ts';
import { AppError } from './errors.ts';
import { changeBan, checkAgentBan, runJailAction } from './jailOps.ts';
import { addManualEntries, problemText } from './manualBlocklist.ts';
import { notifyApproval } from './notifications.ts';

// A request nobody decided on goes stale: the situation it answered has moved on
export const APPROVAL_TTL_MS = 15 * 60 * 1000;
const REASON_MAX = 500;
// Waiting at once for one token: more would bury the person who decides, and their notifications
export const PENDING_MAX = 20;

type Approval = typeof approvals.$inferSelect;
// block: add target to the instance's manual blocklist (jail holds BLOCK_JAIL)
export const BLOCK_JAIL = 'blocklist';
export type ChangeRequest =
  | { hostId: number; action: 'ban' | 'unban' | 'block'; jail: string; target: string }
  | { hostId: number; action: JailAction; jail: string; target?: undefined };

// Pending past their time: expired, so nobody approves something old by mistake
export function expireApprovals(db: Db) {
  db.update(approvals)
    .set({ status: 'expired' })
    .where(and(eq(approvals.status, 'pending'), lt(approvals.expiresAt, new Date())))
    .run();
}

// Asked by a token through MCP: stored, audited, announced; nothing reaches fail2ban yet
export function requestApproval(
  db: Db,
  caller: Caller & { principal: Principal },
  change: ChangeRequest,
  reason?: string,
) {
  const tokenId = caller.principal.kind === 'token' ? caller.principal.id : null;
  if (tokenId !== null) {
    expireApprovals(db);
    const mine = and(eq(approvals.tokenId, tokenId), eq(approvals.status, 'pending'));
    const waiting = db.select({ n: count() }).from(approvals).where(mine).get()?.n ?? 0;
    if (waiting >= PENDING_MAX) {
      throw new AppError('RATE_LIMITED', `${waiting} requests of this token wait for a person already: wait for them`);
    }
  }
  const row = db
    .insert(approvals)
    .values({
      hostId: change.hostId,
      tokenId,
      tokenName: caller.principal.name,
      action: change.action,
      jail: change.jail,
      target: change.target ?? null,
      reason: reason?.trim().slice(0, REASON_MAX) || null,
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
    })
    .returning()
    .get();
  recordAudit(db, caller, {
    action: 'approval.request',
    ok: true,
    hostId: change.hostId,
    target: change.target ?? change.jail,
    detail: `#${row.id} ${change.action}${change.target ? ` in ${change.jail}` : ''}`,
  });
  notifyApproval(db, row);
  return row;
}

export function toApprovalRow(row: Approval, hostName: string): ApprovalRow {
  return {
    id: row.id,
    hostId: row.hostId,
    hostName,
    tokenName: row.tokenName,
    action: row.action,
    jail: row.jail,
    target: row.target,
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    decidedAt: toIso(row.decidedAt),
    decidedBy: row.decidedBy,
    error: row.error,
  };
}

// What this person may see: the instances they can reach, newest first
export function listApprovals(db: Db, principal: Principal, pendingOnly: boolean, limit = 200) {
  expireApprovals(db);
  const rows = db
    .select({ approval: approvals, hostName: hosts.name })
    .from(approvals)
    .innerJoin(hosts, eq(approvals.hostId, hosts.id))
    .where(pendingOnly ? eq(approvals.status, 'pending') : undefined)
    .orderBy(desc(approvals.id))
    .limit(limit)
    .all();
  return rows
    .filter((r) => canAccessHost(principal, r.approval.hostId))
    .map((r) => toApprovalRow(r.approval, r.hostName));
}

// One request of the token that asked it, for the MCP status tool
export function ownApproval(db: Db, tokenId: number, id: number) {
  expireApprovals(db);
  const row = db
    .select({ approval: approvals, hostName: hosts.name })
    .from(approvals)
    .innerJoin(hosts, eq(approvals.hostId, hosts.id))
    .where(and(eq(approvals.id, id), eq(approvals.tokenId, tokenId)))
    .get();
  if (!row) throw new AppError('NOT_FOUND', 'No such request from this token');
  return toApprovalRow(row.approval, row.hostName);
}

// A person decides. Taken from pending in one statement, so two clicks never run it twice.
// Approved: the change runs as theirs (audit, notifications), with the same checks as an AI ban.
export async function decideApproval(
  db: Db,
  connect: ConnectorFactory,
  caller: Caller & { principal: Principal },
  id: number,
  approve: boolean,
) {
  expireApprovals(db);
  const found = db.select().from(approvals).where(eq(approvals.id, id)).get();
  if (!found || !canAccessHost(caller.principal, found.hostId)) throw new AppError('NOT_FOUND', 'Request not found');
  const taken = db
    .update(approvals)
    .set({ status: approve ? 'approved' : 'refused', decidedAt: new Date(), decidedBy: caller.principal.name })
    .where(and(eq(approvals.id, id), eq(approvals.status, 'pending')))
    .returning()
    .get();
  if (!taken) throw new AppError('CONFLICT', `This request is ${found.status} already`);
  const what = `#${id} from ${taken.tokenName}: ${taken.action}`;
  recordAudit(db, caller, {
    action: approve ? 'approval.approve' : 'approval.refuse',
    ok: true,
    hostId: taken.hostId,
    target: taken.target ?? taken.jail,
    detail: what,
  });
  if (!approve) return taken;

  try {
    const host = connect(getHost(db, taken.hostId));
    const { hostId, jail, target, action } = taken;
    if (action === 'block') {
      const done = await addManualEntries(db, host, caller, hostId, target ?? '', {
        comment: `${taken.tokenName} (MCP)`,
        expiresInDays: null,
      });
      const problem = done.refused[0]?.problem;
      if (problem) throw new AppError('FORBIDDEN', problemText[problem]);
    } else if (action === 'ban' || action === 'unban') {
      if (action === 'ban') checkAgentBan(db, caller, { hostId, jail, target: target ?? '' });
      await changeBan(db, caller, host, action, { hostId, jail, target: target ?? '' });
    } else {
      await runJailAction(db, caller, host, { hostId, jail, action });
    }
    return taken;
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 500) : 'Failed';
    db.update(approvals).set({ status: 'failed', error: message }).where(eq(approvals.id, id)).run();
    throw err;
  }
}
