import type { ThreatRow } from './fail2ban.ts';

// How serious the banned addresses are: one rule for the pages, the API and MCP

export type Severity = { info: number; low: number; medium: number; high: number; critical: number };
export const SEVERITY_LEVELS = ['info', 'low', 'medium', 'high', 'critical'] as const;

// Addresses by how often they came back: through recidive is critical, then 10+, 4 to 9, 2 or 3 bans.
// Addresses banned once are the rest of the period. shortcut: threats are capped at 100 by the API,
// past that the low levels are undercounted; add a server count if it matters
export function severityOf(threat: Pick<ThreatRow, 'bans' | 'jails'>): (typeof SEVERITY_LEVELS)[number] {
  // The global view names a jail `<instance>/<jail>`
  if (threat.jails.some((j) => j === 'recidive' || j.endsWith('/recidive'))) return 'critical';
  if (threat.bans >= 10) return 'high';
  if (threat.bans >= 4) return 'medium';
  return 'low';
}

export function severity(threats: Pick<ThreatRow, 'bans' | 'jails'>[], uniqueIps: number): Severity {
  const levels: Severity = { info: Math.max(0, uniqueIps - threats.length), low: 0, medium: 0, high: 0, critical: 0 };
  for (const threat of threats) levels[severityOf(threat)]++;
  return levels;
}

// Percent change, null when there is nothing to compare with
export function trend(current: number, previous: number | null) {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

// The day in one word
export function verdict(levels: Severity, current: number, previous: number): 'busy' | 'rising' | 'calm' {
  if (levels.high + levels.critical > 0) return 'busy';
  if (current > 10 && current > previous * 1.5) return 'rising';
  return 'calm';
}
