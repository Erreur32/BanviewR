import type { JailRow } from '../shared/fail2ban.ts';

// Where a jail stands for Cloudflare, which only sees the web traffic of proxied sites:
// web: guards a site, worth sending; repeat: recidive, those who come back; other: SSH, mail and
// the like, Cloudflare never sees them, sending them only shuts those addresses out of the sites
export type JailKind = 'web' | 'repeat' | 'other';

const WEB_PORT = /\b(https?|80|443|8080|8443)\b/i;
// Words found in the name, filter or log of a jail that guards a site
const WEB_WORDS = [
  'nginx',
  'apache',
  'httpd',
  'npm',
  'caddy',
  'traefik',
  'haproxy',
  'lighttpd',
  'wordpress',
  'wp-',
  'php',
  'http',
  'web',
  'proxy',
  'nextcloud',
  'gitea',
  'vaultwarden',
  'bitwarden',
  'jellyfin',
  'grafana',
  'opengist',
  'bot',
  '4xx',
  '403',
  '404',
  'forbidden',
  'notfound',
  'hack',
  'bad_word',
  'bad-word',
  'badword',
  'shellshock',
  'noscript',
  'overflows',
  'credentials',
];

export function jailKind(jail: Pick<JailRow, 'name' | 'config'>): JailKind {
  if (jail.name === 'recidive' || jail.config?.filter === 'recidive') return 'repeat';
  const port = jail.config?.port?.trim();
  if (port && WEB_PORT.test(port)) return 'web';
  // A port given and not a web one (ssh, smtp, 22): not a site, whatever its name says
  if (port && !/^(all|0:65535|1:65535)$/i.test(port)) return 'other';
  const text = [jail.name, jail.config?.filter, jail.config?.logpath].filter(Boolean).join(' ').toLowerCase();
  return WEB_WORDS.some((word) => text.includes(word)) ? 'web' : 'other';
}
