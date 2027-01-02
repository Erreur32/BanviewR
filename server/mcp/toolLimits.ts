import { AppError } from '../appError.ts';
import type { Db } from '../db/index.ts';

// The endpoint's rate limit counts requests, and one request can start a dozen processes on a machine.
// These tools get the limit of their REST twin, per token; the others keep the endpoint's.
const PER_MINUTE: Record<string, number> = {
  firewall_audit: 10,
  diagnostics: 10,
  jail_checks: 6,
  site_checks: 12,
  overview: 20,
  alerts: 20,
};
const WINDOW_MS = 60_000;
// Tokens are few, tools too: one short list of times each
const calls = new WeakMap<Db, Map<string, number[]>>();

export function assertToolRate(db: Db, tokenId: number, tool: string, now = Date.now()) {
  const max = PER_MINUTE[tool];
  if (max === undefined) return;
  const byKey = calls.get(db) ?? new Map<string, number[]>();
  calls.set(db, byKey);
  const key = `${tokenId} ${tool}`;
  const recent = (byKey.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= max) throw new AppError('RATE_LIMITED', `${tool}: ${max} calls a minute at most`);
  byKey.set(key, [...recent, now]);
}
