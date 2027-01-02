import { type Caller, recordAudit } from '../audit.ts';
import type { Db } from '../db/index.ts';
import { clientKey } from '../ipRange.ts';
import { findApiToken } from './apiTokens.ts';

// A token refused, or used past its rights, leaves a trace in the audit log: a revoked one still tried,
// or a read one trying to ban, is how a stolen token shows. Once per client and cause in a while, so that
// a script in a loop neither buries the log nor fills the disk.

const QUIET_MS = 10 * 60_000;
const KEPT_MAX = 1000;
const told = new WeakMap<Db, Map<string, number>>();

function firstInAWhile(db: Db, key: string) {
  const seen = told.get(db) ?? new Map<string, number>();
  told.set(db, seen);
  const now = Date.now();
  if (now - (seen.get(key) ?? 0) < QUIET_MS) return false;
  // Oldest first out: a flood of causes cannot grow the memory
  if (seen.size >= KEPT_MAX) seen.delete(seen.keys().next().value ?? '');
  seen.delete(key);
  seen.set(key, now);
  return true;
}

function refusal({ revokedAt, expiresAt }: { revokedAt: Date | null; expiresAt: Date | null }) {
  if (revokedAt) return 'revoked';
  if (expiresAt && expiresAt <= new Date()) return 'expired';
  return 'address not allowed';
}

// An Authorization header that gave no principal. The secret itself is never written.
export function auditUnknownToken(db: Db, ip: string, secret: string) {
  const token = findApiToken(db, secret);
  const why = token ? refusal(token) : 'unknown';
  if (!firstInAWhile(db, `${clientKey(ip)} ${token?.id ?? ''} ${why}`)) return;
  recordAudit(
    db,
    { principal: null, ip },
    {
      action: 'token.refused',
      ok: false,
      target: token?.name,
      detail: why,
      actor: token ? { type: 'token', id: token.id, name: token.name } : { type: 'system', id: null, name: 'unknown' },
    },
  );
}

// what: the route or the MCP tool, never what the caller sent
export function auditDeniedToken(db: Db, caller: Caller, what: string, hostId?: number) {
  if (caller.principal?.kind !== 'token') return;
  if (!firstInAWhile(db, `${clientKey(caller.ip)} ${caller.principal.id} ${what}`)) return;
  recordAudit(db, caller, { action: 'token.denied', ok: false, target: what, hostId });
}
