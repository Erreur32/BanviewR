import { z } from 'zod';

// in: traffic from the listed addresses dropped (the machine and its published containers);
// out: traffic to them refused (the machine and its containers cannot reach them); both
export const blocklistDirection = z.enum(['in', 'out', 'both']);
export type BlocklistDirection = z.infer<typeof blocklistDirection>;

export const blocklistBody = z.object({
  name: z.string().trim().min(1).max(64),
  url: z.url({ protocol: /^https?$/ }).max(2048),
  direction: blocklistDirection.default('in'),
});

// On or off, and the direction: at least one of them
export const blocklistPatch = z
  .object({ enabled: z.boolean().optional(), direction: blocklistDirection.optional() })
  .refine((b) => b.enabled !== undefined || b.direction !== undefined, 'Nothing to change');

export const blocklistKind = z.enum(['url', 'manual']);

export const blocklistRow = z.object({
  id: z.number(),
  name: z.string(),
  // url: downloaded every 6 hours; manual: the instance's own list, filled by hand (url is '')
  kind: blocklistKind,
  // To show only: a key it may hold is hidden, the whole address never leaves the server
  url: z.string(),
  enabled: z.boolean(),
  direction: blocklistDirection,
  // The ipsets holding it (set for IPv4, set-6 for IPv6), matched by iptables and ip6tables rules
  set: z.string(),
  loadedAt: z.string().nullable(),
  // IPv4 and IPv6 together, of which entries6 IPv6
  entries: z.number(),
  entries6: z.number(),
  skipped: z.number(),
  // null: never loaded, '': last load worked, otherwise why it failed
  lastError: z.string().nullable(),
  // The last download kept on disk, loaded at start when it is recent or the network is down
  copyAt: z.string().nullable(),
});
export type BlocklistRow = z.infer<typeof blocklistRow>;

// An address or network added by hand to the manual list
export const manualEntryRow = z.object({
  id: z.number(),
  entry: z.string(),
  comment: z.string().nullable(),
  addedBy: z.string(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
});
export type ManualEntryRow = z.infer<typeof manualEntryRow>;

// One address, or a pasted list: one per line, or separated by spaces, commas or semicolons; # starts a comment
// The manual list's room, and the least room of every firewall set (a set cannot grow in place)
// A set taken over from another tool can be large (74 000 entries seen on a real machine)
export const MANUAL_MAX = 100_000;
export const MANUAL_TEXT_MAX = 200_000;
export const manualAddBody = z.object({
  text: z.string().min(1).max(MANUAL_TEXT_MAX),
  comment: z.string().trim().max(200).nullable().default(null),
  expiresInDays: z.number().int().min(1).max(3650).nullable().default(null),
});

// Why an entry was not added
export const entryProblem = z.enum(['invalid', 'tooWide', 'protected', 'full']);
export type EntryProblem = z.infer<typeof entryProblem>;

export const manualAddResult = z.object({
  added: z.number(),
  already: z.number(),
  // The first ones only: a pasted file can hold thousands
  refused: z.array(z.object({ entry: z.string(), problem: entryProblem })),
  refusedTotal: z.number(),
});
export type ManualAddResult = z.infer<typeof manualAddResult>;

export const manualListResult = z.object({
  blocklist: blocklistRow.nullable(),
  entries: z.array(manualEntryRow),
  // Entries matching the search, of which the first ones are listed
  total: z.number(),
});

// The lists of an instance holding an address, from the firewall, and the manual entries covering it
export const holdingResult = z.object({
  lists: z.array(z.object({ id: z.number(), name: z.string(), kind: blocklistKind })),
  entries: z.array(manualEntryRow),
});
export type HoldingResult = z.infer<typeof holdingResult>;

// Public lists offered in the form, none is added without an admin choosing it
export const BLOCKLIST_PRESETS = [
  { name: 'Spamhaus DROP', url: 'https://www.spamhaus.org/drop/drop.txt' },
  { name: 'Spamhaus DROP IPv6', url: 'https://www.spamhaus.org/drop/dropv6.txt' },
  { name: 'blocklist.de all', url: 'https://lists.blocklist.de/lists/all.txt' },
  { name: 'CINS Army', url: 'https://cinsscore.com/list/ci-badguys.txt' },
  { name: 'GreenSnow', url: 'https://blocklist.greensnow.co/greensnow.txt' },
  { name: 'BruteForceBlocker', url: 'https://danger.rulez.sk/projects/bruteforceblocker/blist.php' },
  { name: 'Tor exit nodes', url: 'https://check.torproject.org/torbulkexitlist' },
  {
    name: 'Data-Shield',
    url: 'https://cdn.jsdelivr.net/gh/duggytuxy/Data-Shield_IPv4_Blocklist@main/prod_data-shield_ipv4_blocklist.txt',
  },
] as const;
