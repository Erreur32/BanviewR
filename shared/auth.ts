import { z } from 'zod';
import { banTarget } from './fail2ban.ts';

// Scopes are ordered: admin includes write, write includes read
export const scope = z.enum(['read', 'write', 'admin']);
export type Scope = z.infer<typeof scope>;

// operator bans, unbans and drives jails, admin also manages the app
export const role = z.enum(['admin', 'operator', 'viewer']);
export type Role = z.infer<typeof role>;

export const username = z
  .string()
  .regex(/^[a-zA-Z0-9._-]{3,32}$/, '3 to 32 characters: letters, digits, dot, dash, underscore');
// Upper bound keeps argon2 hashing cost bounded
export const password = z.string().min(10).max(256);

export const credentials = z.object({ username, password });

// PNG, JPEG or WebP; the web app sends a 256 px square well under this
export const AVATAR_MAX_BYTES = 256 * 1024;
export const avatarUpload = z.object({
  image: z
    .string()
    .max(Math.ceil(AVATAR_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64'),
});

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
// 'browser' follows the browser time zone, anything else is an IANA name (Europe/Paris, UTC...)
export const timezone = z.union([z.literal('browser'), z.string().max(64).refine(isTimeZone, 'Unknown time zone')]);

// avatarAt: when the picture was set, null shows initials
export const userInfo = z.object({
  id: z.number(),
  username: z.string(),
  role,
  timezone: z.string(),
  avatarAt: z.string().nullable(),
  mustChangePassword: z.boolean(),
  // Two-factor sign-in turned on (a code from an authenticator app after the password)
  totp: z.boolean(),
});
export type UserInfo = z.infer<typeof userInfo>;

// Signing in: the user, or with two-factor a challenge to send back with the code
export const loginResult = z.object({ user: userInfo.nullable(), challenge: z.string().nullable() });
export type LoginResult = z.infer<typeof loginResult>;
// A code from the app (6 digits) or a recovery code (xxxx-xxxx-xx)
export const secondFactor = z.string().trim().min(6).max(32);
export const loginCode = z.object({ challenge: z.string().max(64), code: secondFactor });

// Starting the setup: what the authenticator app needs, as a QR code (SVG) and as text
export const totpSetup = z.object({ secret: z.string(), uri: z.string(), qrSvg: z.string() });
export type TotpSetup = z.infer<typeof totpSetup>;
export const totpStatus = z.object({ enabled: z.boolean(), recoveryCodesLeft: z.number() });
export type TotpStatus = z.infer<typeof totpStatus>;

export const authStatus = z.object({
  ok: z.literal(true),
  setupRequired: z.boolean(),
  user: userInfo.nullable(),
});
export type AuthStatus = z.infer<typeof authStatus>;

export const userRow = userInfo.extend({
  disabledAt: z.string().nullable(),
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
});
export type UserRow = z.infer<typeof userRow>;

// Session ids are the SHA-256 of the cookie: showing them gives nothing to sign in with
export const sessionId = z.string().regex(/^[0-9a-f]{64}$/);
export const sessionRow = z.object({
  id: sessionId,
  ip: z.string(),
  userAgent: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  current: z.boolean(),
});
export type SessionRow = z.infer<typeof sessionRow>;

export const tokenRow = z.object({
  id: z.number(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(scope),
  hostIds: z.array(z.number()).nullable(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  // MCP changes run at once, without a person approving each one
  mcpDirectWrite: z.boolean(),
  // Accepted by the MCP endpoint only, refused by the REST API
  mcpOnly: z.boolean(),
  // Refused from any other address; null: accepted from anywhere
  allowedIps: z.array(z.string()).nullable(),
});
export type TokenRow = z.infer<typeof tokenRow>;

export const TOKEN_DAYS = 90;

export const createTokenBody = z
  .object({
    name: z.string().trim().min(1).max(64),
    scopes: z.array(scope).min(1),
    hostIds: z.array(z.number().int().positive()).min(1).nullable().default(null),
    // Left out: 90 days. Never ending has to be asked for, with null
    expiresInDays: z.number().int().min(1).max(3650).nullable().default(TOKEN_DAYS),
    allowedIps: z.array(banTarget).min(1).max(50).nullable().default(null),
    mcpDirectWrite: z.boolean().default(false),
    mcpOnly: z.boolean().default(false),
  })
  // admin manages users and tokens for every instance, so it cannot be limited to some of them
  .refine((t) => t.hostIds === null || !t.scopes.includes('admin'), {
    message: 'A token limited to some instances cannot have the admin scope',
    path: ['scopes'],
  });

export const auditRow = z.object({
  id: z.number(),
  at: z.string(),
  actorType: z.enum(['user', 'token', 'system']),
  actorName: z.string(),
  hostId: z.number().nullable(),
  action: z.string(),
  target: z.string().nullable(),
  ok: z.boolean(),
  detail: z.string().nullable(),
  ip: z.string(),
});
export type AuditRow = z.infer<typeof auditRow>;
