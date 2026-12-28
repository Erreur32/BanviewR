import { ALLOW_GROUPS } from './allowGroups.ts';

// Search params of the pages a figure links to, so that they open on what was clicked

export const ADDRESS_PERIODS = ['day', 'week', 'month'] as const;
// serious: high and critical together, as the dashboard counts them
export const ADDRESS_LEVELS = ['all', 'serious', 'info', 'low', 'medium', 'high', 'critical'] as const;
export const JAIL_TABS = ['jails', 'bans', 'attempts'] as const;
export const STATS_TABS = ['live', 'trends', 'attackers', 'addresses'] as const;
// you: would the reader be banned; then one tab per kind of address
export const ALLOW_TABS = ['you', ...ALLOW_GROUPS] as const;
// What the firewall holds first, then the lists that fill it
export const BLOCK_TABS = ['sets', 'lists'] as const;

type Search = Record<string, unknown>;
const known = <T extends string>(allowed: readonly T[], value: unknown) => allowed.find((v) => v === value);

export function addressesSearch(search: Search) {
  const period = known(ADDRESS_PERIODS, search.period);
  const level = known(ADDRESS_LEVELS, search.level);
  return { ...(period && { period }), ...(level && { level }) };
}

const tabSearch =
  <T extends string>(tabs: readonly T[]) =>
  (search: Search): { tab?: T } => {
    const tab = known(tabs, search.tab);
    return tab ? { tab } : {};
  };
export const jailsSearch = tabSearch(JAIL_TABS);
export const allowSearch = tabSearch(ALLOW_TABS);
export const blockSearch = tabSearch(BLOCK_TABS);
const statsTab = tabSearch(STATS_TABS);
// period and level: for the addresses tab
export const statsSearch = (search: Search) => ({ ...statsTab(search), ...addressesSearch(search) });
