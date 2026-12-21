import { z } from 'zod';
import { localDetection } from './hosts.ts';

// Every API response is wrapped as { success: true, result }.
// Errors are reported inside result (ok: false), still with HTTP 200.
export const apiResponse = <T extends z.ZodType>(result: T) => z.object({ success: z.literal(true), result });

export type ApiResponse<T> = { success: true; result: T };

// Response schema for a successful result: { ok: true, ...fields }
export const okResponse = <T extends z.ZodRawShape>(fields: T = {} as T) =>
  apiResponse(z.object({ ok: z.literal(true), ...fields }));

// Stable codes the web app can map to translated messages
export const apiErrorCode = z.enum([
  'VALIDATION',
  'BAD_REQUEST',
  'NOT_FOUND',
  'CONFLICT',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'INVALID_CREDENTIALS',
  // Two-factor: the code from the app (or the recovery code) is wrong or already used
  'INVALID_CODE',
  // The key that reads two-factor secrets is gone: only a recovery code works
  'TOTP_KEY_LOST',
  'LOCKED',
  // The password must be typed again before this action (sensitive admin changes)
  'REAUTH_REQUIRED',
  // An admin chose this password: nothing else works until the user picks their own
  'PASSWORD_CHANGE_REQUIRED',
  'ACCOUNT_DISABLED',
  'RATE_LIMITED',
  // READ_ONLY=true: this BanviewR does not change fail2ban or the firewall
  'READ_ONLY',
  // An allowed address the config gives (jail.local and the like): BanviewR cannot take it out
  'FROM_CONFIG',
  'UNAVAILABLE',
  'INTERNAL',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCode>;

export const apiErrorResult = z.object({
  ok: z.literal(false),
  code: apiErrorCode,
  error: z.string(),
});
export type ApiErrorResult = z.infer<typeof apiErrorResult>;

export const healthResult = z.object({
  ok: z.boolean(),
  version: z.string(),
  uptime: z.number(),
  fail2ban: localDetection,
  // READ_ONLY=true: the UI hides every action on fail2ban and says why
  readOnly: z.boolean(),
});
export type HealthResult = z.infer<typeof healthResult>;
