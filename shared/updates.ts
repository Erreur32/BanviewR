import { z } from 'zod';

// Opt-in check of the latest BanviewR release on GitHub: off until an admin turns it on
export const updateStatus = z.object({
  enabled: z.boolean(),
  current: z.string(),
  // Last release seen on GitHub, null before a check worked
  latest: z.string().nullable(),
  // Release notes of the latest version, built from its tag (never taken from the answer)
  url: z.string().nullable(),
  newer: z.boolean(),
  checkedAt: z.string().nullable(),
  // Why the last check failed, null when it worked
  error: z.string().nullable(),
});
export type UpdateStatus = z.infer<typeof updateStatus>;

const VERSION = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

// Release versions only (x.y.z): a pre-release or a malformed tag is never offered
export function parseVersion(text: string): [number, number, number] | null {
  const m = VERSION.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function isNewer(candidate: string, current: string) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
