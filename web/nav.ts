import type { IconName } from './components/NavIcon.tsx';

// Menu groups, one subject each; adminOnly items are hidden from the other roles, and a group left
// with nothing is not shown
export const NAV_GROUPS = [
  {
    id: 'watch',
    items: [
      { to: '/', label: 'nav.dashboard', icon: 'dashboard' },
      { to: '/live', label: 'nav.live', icon: 'live' },
      { to: '/stats', label: 'nav.stats', icon: 'stats' },
    ],
  },
  {
    id: 'ban',
    items: [
      { to: '/jails', label: 'nav.jails', icon: 'jails' },
      { to: '/allowlist', label: 'nav.allowlist', icon: 'allowlist' },
      { to: '/blocklists', label: 'nav.blocklists', icon: 'blocklists' },
      { to: '/firewall', label: 'nav.firewall', icon: 'firewall' },
      { to: '/approvals', label: 'nav.approvals', icon: 'approvals' },
    ],
  },
  {
    id: 'fail2ban',
    items: [
      { to: '/instances', label: 'nav.instances', icon: 'instances' },
      { to: '/log', label: 'nav.log', icon: 'log' },
      { to: '/config', label: 'nav.config', icon: 'config', adminOnly: true },
      { to: '/templates', label: 'nav.library', icon: 'library', adminOnly: true },
    ],
  },
  {
    id: 'services',
    items: [
      { to: '/external/cloudflare', label: 'nav.cloudflare', icon: 'cloud', adminOnly: true },
      { to: '/external/geoip', label: 'nav.geoip', icon: 'geoip', adminOnly: true },
    ],
  },
  {
    id: 'admin',
    items: [
      { to: '/admin/users', label: 'nav.users', icon: 'users', adminOnly: true },
      { to: '/admin/tokens', label: 'nav.tokens', icon: 'tokens', adminOnly: true },
      { to: '/admin/audit', label: 'nav.audit', icon: 'audit', adminOnly: true },
      { to: '/admin/notifications', label: 'nav.notifications', icon: 'notifications', adminOnly: true },
      { to: '/admin/updates', label: 'nav.updates', icon: 'download', adminOnly: true },
    ],
  },
  {
    // The menu adds the API documentation here: a link outside the app, not one of its pages
    id: 'help',
    items: [{ to: '/help', label: 'nav.commands', icon: 'help' }],
  },
] as const satisfies {
  id: string;
  items: { to: string; label: string; icon: IconName; adminOnly?: boolean }[];
}[];

export type NavItem = { to: string; label: string; icon: IconName };

// Not in the menu, still found by the search: a tab of the statistics, and the page behind the user's name
const SEARCH_ONLY = [
  { to: '/addresses', label: 'nav.addresses', icon: 'addresses' },
  { to: '/preferences', label: 'nav.preferences', icon: 'preferences' },
] as const satisfies NavItem[];

// The menu a role sees
export function navGroups(isAdmin: boolean) {
  return NAV_GROUPS.map((group) => ({
    id: group.id,
    items: group.items.filter((item) => isAdmin || !('adminOnly' in item)),
  })).filter((group) => group.items.length > 0);
}

// Pages a role may open from the search, in menu order
export function navItems(isAdmin: boolean): NavItem[] {
  return [...navGroups(isAdmin).flatMap((group) => group.items), ...SEARCH_ONLY];
}

// Case and accents do not count: "prefe" finds "Préférences"
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export function matchLabel(query: string, label: string) {
  return fold(label).includes(fold(query.trim()));
}
