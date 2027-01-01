import { ALLOW_GROUPS } from './allowGroups.ts';
import { HELP_GROUPS, type HelpGroup } from './helpCommands.ts';

// The tabs of each page, the end of its address, and the search params a figure links with

export const ADDRESS_PERIODS = ['day', 'week', 'month'] as const;
// serious: high and critical together, as the dashboard counts them
export const ADDRESS_LEVELS = ['all', 'serious', 'info', 'low', 'medium', 'high', 'critical'] as const;
export const JAIL_TABS = ['jails', 'bans', 'attempts'] as const;
export const STATS_TABS = ['live', 'trends', 'attackers', 'addresses'] as const;
// you: would the reader be banned; then one tab per kind of address
export const ALLOW_TABS = ['you', ...ALLOW_GROUPS] as const;
// What the firewall holds first, then the lists that fill it
export const BLOCK_TABS = ['sets', 'lists'] as const;

export const INSTANCE_TABS = ['machines', 'local'] as const;
export const HELP_TABS = Object.keys(HELP_GROUPS) as HelpGroup[];

export const PAGE_TABS = {
  '/allowlist': ALLOW_TABS,
  '/blocklists': BLOCK_TABS,
  '/help': HELP_TABS,
  '/instances': INSTANCE_TABS,
  '/jails': JAIL_TABS,
  '/stats': STATS_TABS,
} as const satisfies Record<string, readonly string[]>;
export type TabPath = keyof typeof PAGE_TABS;

// The address of a page on its usual tab. A plain string: the router types only know the form with a tab
export const pagePath = (page: TabPath): string => page;

// What to do with the tab an address asks for. Until v0.70.1 it was ?tab=: old links still work.
// undefined: nothing, the address is right
export function tabRedirect(page: TabPath, tab: string | undefined, oldTab: unknown) {
  const exists = (value: unknown) => PAGE_TABS[page].find((t) => t === value);
  if (tab === undefined) {
    const moved = exists(oldTab);
    return moved && { tab: moved };
  }
  return exists(tab) ? undefined : { tab: undefined };
}

type Search = Record<string, unknown>;
const known = <T extends string>(allowed: readonly T[], value: unknown) => allowed.find((v) => v === value);

export function addressesSearch(search: Search) {
  const period = known(ADDRESS_PERIODS, search.period);
  const level = known(ADDRESS_LEVELS, search.level);
  return { ...(period && { period }), ...(level && { level }) };
}
