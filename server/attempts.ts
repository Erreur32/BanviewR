import type { AttemptsResult } from '../shared/logs.ts';
import type { Fail2banConnector } from './connectors/connector.ts';

// What fail2ban is counting now, per address and jail, against the jail's maxretry. Addresses already
// banned in that jail are left out: their count no longer matters.
export async function readAttempts(host: Fail2banConnector): Promise<AttemptsResult> {
  const jails = await host.listJails();
  const settings = await Promise.all(jails.map((jail) => host.jailSettings(jail.name)));
  const byJail = new Map(jails.map((jail, i) => [jail.name, { banned: new Set(jail.bannedIps), ...settings[i] }]));
  const windows = Object.fromEntries(jails.map((jail, i) => [jail.name, settings[i]?.findtime ?? 600]));
  const { readable, attempts } = await host.attempts(windows);
  return {
    readable,
    attempts: attempts.flatMap((a) => {
      const jail = byJail.get(a.jail);
      if (!jail || jail.banned.has(a.ip)) return [];
      return [{ ...a, maxretry: jail.maxretry ?? 0, findtime: jail.findtime ?? 0 }];
    }),
  };
}
