import { z } from 'zod';

export const blocklistBody = z.object({
  name: z.string().trim().min(1).max(64),
  url: z.url({ protocol: /^https?$/ }).max(2048),
});

export const blocklistKind = z.enum(['url', 'manual']);

export const blocklistRow = z.object({
  id: z.number(),
  name: z.string(),
  // url: downloaded every 6 hours; manual: the instance's own list, filled by hand (url is '')
  kind: blocklistKind,
  url: z.string(),
  enabled: z.boolean(),
  // The ipset holding it, matched by an iptables DROP rule on input
  set: z.string(),
  loadedAt: z.string().nullable(),
  entries: z.number(),
  skipped: z.number(),
  // null: never loaded, '': last load worked, otherwise why it failed
  lastError: z.string().nullable(),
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

// Public IPv4 lists offered in the form, none is added without an admin choosing it
export const BLOCKLIST_PRESETS = [
  { name: 'Spamhaus DROP', url: 'https://www.spamhaus.org/drop/drop.txt' },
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
