import { and, eq, isNull, sql } from 'drizzle-orm';
import { AppError } from '../errors.ts';
import type { Db } from './index.ts';
import { apiTokens, hosts, settings, users } from './schema.ts';

export function getHost(db: Db, id: number) {
  const host = db.select().from(hosts).where(eq(hosts.id, id)).get();
  if (!host) throw new AppError('NOT_FOUND', 'Instance not found');
  return host;
}

const PRIMARY_KEY = 'hosts.primary';

// The instance an admin marked as the main one (the fail2ban that guards the network), null if none
export function primaryHostId(db: Db) {
  const value = db.select().from(settings).where(eq(settings.key, PRIMARY_KEY)).get()?.value;
  return typeof value === 'number' ? value : null;
}

export const setPrimaryHost = (db: Db, hostId: number) =>
  void db
    .insert(settings)
    .values({ key: PRIMARY_KEY, value: hostId })
    .onConflictDoUpdate({ target: settings.key, set: { value: hostId } })
    .run();

// The main instance first (the app opens on it), then the machine BanviewR runs on, then the agents,
// each group in creation order
export function listHosts(db: Db) {
  const primary = primaryHostId(db);
  const rank = (host: typeof hosts.$inferSelect) => {
    if (host.id === primary) return 0;
    return host.mode === 'agent' ? 2 : 1;
  };
  return db
    .select()
    .from(hosts)
    .orderBy(hosts.id)
    .all()
    .sort((a, b) => rank(a) - rank(b));
}

// Usernames are unique without regard to case (index users_username_nocase)
export const usernameIs = (name: string) => sql`lower(${users.username}) = lower(${name})`;

// Tokens die with the admin rights of whoever created them
export function revokeTokensCreatedBy(db: Db, userId: number) {
  return db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.createdBy, userId), isNull(apiTokens.revokedAt)))
    .run().changes;
}
