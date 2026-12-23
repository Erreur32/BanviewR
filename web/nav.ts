import type { IconName } from './components/NavIcon.tsx';

// Menu groups of the validated mockup (style C, folding of D, rail E); adminOnly groups and items
// are hidden from the other roles
export const NAV_GROUPS = [
  {
    id: 'watch',
    items: [
      { to: '/', label: 'nav.dashboard', icon: 'dashboard' },
      { to: '/stats', label: 'nav.stats', icon: 'stats' },
      { to: '/addresses', label: 'nav.addresses', icon: 'addresses' },
      { to: '/live', label: 'nav.live', icon: 'live' },
      { to: '/log', label: 'nav.log', icon: 'log' },
    ],
  },
  {
    id: 'act',
    items: [
      { to: '/approvals', label: 'nav.approvals', icon: 'approvals' },
      { to: '/jails', label: 'nav.jails', icon: 'jails' },
      { to: '/allowlist', label: 'nav.allowlist', icon: 'allowlist' },
      { to: '/firewall', label: 'nav.firewall', icon: 'firewall' },
      { to: '/blocklists', label: 'nav.blocklists', icon: 'blocklists' },
      { to: '/config', label: 'nav.config', icon: 'config', adminOnly: true },
      { to: '/library', label: 'nav.library', icon: 'library', adminOnly: true },
    ],
  },
  {
    id: 'configure',
    items: [
      { to: '/instances', label: 'nav.instances', icon: 'instances' },
      { to: '/admin/cloudflare', label: 'nav.cloudflare', icon: 'cloud', adminOnly: true },
      { to: '/admin/geoip', label: 'nav.geoip', icon: 'geoip', adminOnly: true },
    ],
  },
  {
    // Preferences are every account's: the other roles see this group with them alone
    id: 'admin',
    items: [
      { to: '/admin/users', label: 'nav.users', icon: 'users', adminOnly: true },
      { to: '/admin/tokens', label: 'nav.tokens', icon: 'tokens', adminOnly: true },
      { to: '/admin/audit', label: 'nav.audit', icon: 'audit', adminOnly: true },
      { to: '/admin/notifications', label: 'nav.notifications', icon: 'notifications', adminOnly: true },
      { to: '/admin/updates', label: 'nav.updates', icon: 'download', adminOnly: true },
      { to: '/preferences', label: 'nav.preferences', icon: 'preferences' },
    ],
  },
  {
    // The menu adds the API documentation here: a link outside the app, not one of its pages
    id: 'help',
    items: [{ to: '/help', label: 'nav.commands', icon: 'help' }],
  },
] as const satisfies {
  id: string;
  adminOnly?: boolean;
  items: { to: string; label: string; icon: IconName; adminOnly?: boolean }[];
}[];

export type NavItem = { to: string; label: string; icon: IconName };

// Pages a role may open, in menu order (adminOnly groups and items are for admins)
export function navItems(isAdmin: boolean): NavItem[] {
  return NAV_GROUPS.filter((group) => isAdmin || !('adminOnly' in group)).flatMap((group) =>
    group.items.filter((item) => isAdmin || !('adminOnly' in item)),
  );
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
