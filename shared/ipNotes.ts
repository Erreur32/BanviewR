import { z } from 'zod';
import { unbanTarget } from './fail2ban.ts';

// Comments and tags people put on an address or a network. Kept in BanviewR only, the same on every instance.

// The category colours of the theme (--color-cat-N)
export const TAG_COLORS = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'] as const;
export const tagColor = z.enum(TAG_COLORS);
export type TagColor = z.infer<typeof tagColor>;

export const ipTagBody = z.object({ name: z.string().trim().min(1).max(30), color: tagColor });
export const ipTag = ipTagBody.extend({ id: z.number().int() });
export type IpTag = z.infer<typeof ipTag>;

// An address, a network, or a host name already in an allow list
export const noteEntry = z.union([unbanTarget, z.hostname()]);

export const ipNoteFields = z.object({
  comment: z.string().trim().max(200),
  tagIds: z.array(z.number().int().positive()).max(10),
});
export type IpNoteFields = z.infer<typeof ipNoteFields>;

export const ipNote = z.object({ entry: z.string(), comment: z.string(), tags: z.array(ipTag) });
export type IpNote = z.infer<typeof ipNote>;

// A whole note: an empty comment and no tag forget it
export const ipNoteBody = ipNoteFields.extend({ entry: noteEntry });
export type IpNoteBody = z.infer<typeof ipNoteBody>;
