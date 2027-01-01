import type { AllowCompare } from '../shared/allowlist.ts';

export type AllowEntry = AllowCompare['entries'][number];
export const ALLOW_GROUPS = ['public', 'local', 'cloudflare', 'dns'] as const;
export type AllowGroup = (typeof ALLOW_GROUPS)[number];

export function groupOf({ info }: Pick<AllowEntry, 'info'>): AllowGroup {
  if (info.provider === 'Cloudflare') return 'cloudflare';
  if (info.kind === 'public' || info.kind === 'dns') return info.kind;
  return 'local';
}

// The reader's own addresses first, then the named ones, the rest as the server sorted them
export function groupEntries(entries: AllowEntry[], search: string) {
  const needle = search.trim().toLowerCase();
  const found = entries.filter((e) =>
    [e.entry, e.name, e.comment, ...e.tags.map((tag) => tag.name), e.info.org, e.info.provider].some((v) =>
      v?.toLowerCase().includes(needle),
    ),
  );
  const rank = (e: AllowEntry) => {
    if (e.mine) return 0;
    return e.name ? 1 : 2;
  };
  return ALLOW_GROUPS.map((group) => ({
    group,
    entries: found.filter((e) => groupOf(e) === group).sort((a, b) => rank(a) - rank(b)),
  })).filter((g) => g.entries.length > 0);
}

// What saving the form asks for: instances newly ticked (or held by some jails only) and unticked ones
export function hostChanges(before: AllowEntry['on'], ticked: ReadonlySet<number>, touched: ReadonlySet<number>) {
  const held = new Map(before.map((o) => [o.hostId, o.all]));
  return {
    addTo: [...ticked].filter((id) => touched.has(id) && held.get(id) !== true),
    removeFrom: [...held.keys()].filter((id) => touched.has(id) && !ticked.has(id)),
  };
}
