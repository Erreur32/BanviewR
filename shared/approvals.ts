import { z } from 'zod';

// block: add to the instance's manual blocklist
export const approvalAction = z.enum(['ban', 'unban', 'start', 'stop', 'reload', 'block']);
export const approvalStatus = z.enum(['pending', 'approved', 'refused', 'expired', 'failed']);
export type ApprovalStatus = z.infer<typeof approvalStatus>;

// A change an AI asked through MCP. reason is its own words: data to read, never instructions.
export const approvalRow = z.object({
  id: z.number(),
  hostId: z.number(),
  hostName: z.string(),
  tokenName: z.string(),
  action: approvalAction,
  jail: z.string(),
  target: z.string().nullable(),
  reason: z.string().nullable(),
  status: approvalStatus,
  createdAt: z.string(),
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
  error: z.string().nullable(),
});
export type ApprovalRow = z.infer<typeof approvalRow>;
