import { z } from 'zod';
import { unbanTarget } from './fail2ban.ts';

// Bans also sent to Cloudflare, for sites behind its proxy: there the firewall only sees Cloudflare's
// addresses and cannot stop the attacker. Comes on top of the firewall, never instead of it.

// list: one IP list per account, blocked by a custom rule the admin adds to the zones of their choice.
// rules: IP Access Rules, for an account whose only list (free plan) is taken; on the whole account
// or on one zone.
export const CLOUDFLARE_METHODS = ['list', 'rules'] as const;
export const cloudflareMethod = z.enum(CLOUDFLARE_METHODS);
export type CloudflareMethod = z.infer<typeof cloudflareMethod>;
export const cloudflareScope = z.enum(['account', 'zone']);

// It ends up in a URL path
const cloudflareId = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{32}$/i, 'A Cloudflare id is 32 hexadecimal characters');
const token = z
  .string()
  .trim()
  .regex(/^[\w-]{20,200}$/, 'Invalid token');
// What Cloudflare takes as a list name
const listName = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,50}$/, 'Lowercase letters, digits and _ only');
const name = z.string().trim().min(1).max(64);

// Which bans are sent: chosen jails of chosen instances, nothing by default
export const cloudflareSources = z
  .array(z.object({ hostId: z.number().int().positive(), jails: z.array(z.string().min(1).max(128)).min(1).max(200) }))
  .max(200);
export type CloudflareSources = z.infer<typeof cloudflareSources>;

export const cloudflareBody = z
  .object({
    name,
    method: cloudflareMethod,
    scope: cloudflareScope,
    scopeId: cloudflareId,
    token,
    listName,
    sources: cloudflareSources,
  })
  .refine((b) => b.method === 'rules' || b.scope === 'account', { message: 'A list belongs to an account' });

export const cloudflarePatch = z.object({
  name: name.optional(),
  token: token.optional(),
  enabled: z.boolean().optional(),
  sources: cloudflareSources.optional(),
});

// held: many blocks would go at once although their bans had not ended, waiting for a person;
// full: 80 % of what Cloudflare takes; waiting: it asked to slow down, sent again a little later
export const cloudflareState = z.enum(['never', 'ok', 'held', 'full', 'waiting', 'error']);
export type CloudflareState = z.infer<typeof cloudflareState>;

export const cloudflareRow = z.object({
  id: z.number().int(),
  name: z.string(),
  method: cloudflareMethod,
  scope: cloudflareScope,
  scopeId: z.string(),
  listName: z.string(),
  enabled: z.boolean(),
  sources: cloudflareSources,
  state: cloudflareState,
  blocked: z.number().int(),
  // Bans left out: private, allowed, signed-in user, Cloudflare's own or other published ranges
  skipped: z.number().int(),
  // Blocks waiting for a confirmation to be removed
  held: z.number().int(),
  // Instances that did not answer: their blocks are kept until their ban ends
  silentHosts: z.array(z.number().int()),
  // Instances with more running bans than BanviewR reads at once: the oldest were left out
  cappedHosts: z.array(z.number().int()),
  lastSyncAt: z.string().nullable(),
  lastError: z.string().nullable(),
});
export type CloudflareRow = z.infer<typeof cloudflareRow>;

export const cloudflareEntry = z.object({
  entry: z.string(),
  sources: z.array(z.object({ hostId: z.number().int(), jail: z.string(), ip: z.string() })),
  sentAt: z.string(),
});
export type CloudflareEntry = z.infer<typeof cloudflareEntry>;

export const cloudflareUnblockBody = z.object({ entry: unbanTarget });
