import { eq } from 'drizzle-orm';
import { type AllowName, allowKey } from './allowlist.ts';
import type { Caller } from './audit.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import type { Db } from './db/index.ts';
import { allowNames } from './db/schema.ts';
import { changeJailSettings, ignoreOverview } from './jailSettings.ts';
import { notifyAction } from './notifications.ts';

// What needs the database, apart from allowlist.ts: the agent's binary holds that one and must not grow

export const listAllowNames = (db: Db): AllowName[] =>
  db.select({ entry: allowNames.entry, name: allowNames.name, mine: allowNames.mine }).from(allowNames).all();

// Nothing to remember: no row
export function setAllowName(db: Db, { entry, name, mine }: AllowName) {
  const key = allowKey(entry);
  if (!name && !mine) {
    db.delete(allowNames).where(eq(allowNames.entry, key)).run();
    return;
  }
  db.insert(allowNames)
    .values({ entry: key, name, mine })
    .onConflictDoUpdate({ target: allowNames.entry, set: { name, mine } })
    .run();
}

// Puts an entry in every running jail of an instance, or takes it out of them, one jail after the
// other: each is audited, jails already as asked are left alone. Returns the jails changed.
export async function changeAllowed(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  { hostId, entry, action }: { hostId: number; entry: string; action: 'add' | 'remove' },
) {
  const key = allowKey(entry);
  const { jails, entries } = await ignoreOverview(host, '127.0.0.1');
  // As fail2ban writes it: what it must be given to take it out
  const held = entries.filter((e) => allowKey(e.entry) === key);
  const has = (jail: string) => held.filter((e) => e.jails.includes(jail)).map((e) => e.entry);
  const todo = jails.filter((jail) => has(jail).length > 0 === (action === 'remove'));
  let persisted = true;
  for (const jail of todo) {
    const change = action === 'add' ? { ignoreipAdd: [key] } : { ignoreipRemove: has(jail) };
    const done = await changeJailSettings(db, caller, host, hostId, jail, change, false);
    persisted &&= done.persisted;
  }
  if (todo.length > 0) {
    notifyAction(db, caller, {
      hostId,
      action: action === 'add' ? 'allowed' : 'stopped allowing',
      target: key,
      jail: null,
    });
  }
  return { jails: todo.length, persisted };
}
