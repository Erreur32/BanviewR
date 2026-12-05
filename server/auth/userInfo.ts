import type { UserInfo } from '../../shared/auth.ts';
import { toIso } from '../dates.ts';
import type { users } from '../db/schema.ts';
import { hasTwoFactor } from './twoFactor.ts';

// An account as the web app sees it: never the hashes or the two-factor secret
export const toUserInfo = (u: typeof users.$inferSelect): UserInfo => ({
  id: u.id,
  username: u.username,
  role: u.role,
  timezone: u.timezone,
  avatarAt: toIso(u.avatarAt),
  mustChangePassword: u.mustChangePassword,
  totp: hasTwoFactor(u),
});
