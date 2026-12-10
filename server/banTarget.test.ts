import { describe, expect, it } from 'vitest';
import { banTarget } from './banTarget.ts';

const npm = (host: string, path: string) => [
  '[',
  '10/Dec/2026:17:45:52 +0100',
  `] - 403 403 - GET https ${host} "${path}" [Client 192.0.2.7] [Length 150] "-" "curl"`,
];

describe('ban target', () => {
  it('reads the site and path of Nginx Proxy Manager lines, the most common one', () => {
    const matches = [
      npm('emoji.example.fr', '/.gitmodules'),
      npm('Emoji.example.fr', '/.env?x=1'),
      npm('other.example.fr', '/.env'),
    ];
    expect(banTarget(JSON.stringify(matches))).toEqual({ domain: 'emoji.example.fr', path: '/.env' });
  });

  it('reads Apache vhost lines, and the path alone from a plain request line', () => {
    const vhost = 'www.example.org:443 192.0.2.7 - - [10/Dec/2026:17:00:00 +0100] "POST /wp-login.php HTTP/1.1" 200 12';
    expect(banTarget(JSON.stringify([[vhost]]))).toEqual({ domain: 'www.example.org', path: '/wp-login.php' });
    const custom = '] 192.0.2.7 192.0.2.8 - - st3ve.example "GET /wp-login.php HTTP/1.1" 404 11653 "-" "-"';
    expect(banTarget(JSON.stringify([['[', '09/Dec/2026:09:03:53 +0100', custom]]))).toEqual({
      domain: 'st3ve.example',
      path: '/wp-login.php',
    });
    const combined = '192.0.2.7 - - [10/Dec/2026:17:00:00 +0100] "GET /admin HTTP/1.1" 404 12';
    expect(banTarget(JSON.stringify([[combined]]))).toEqual({ domain: '', path: '/admin' });
  });

  it('keeps the path but not a Host header that is no domain, and stays quick on a long line', () => {
    expect(banTarget(JSON.stringify([npm('192.0.2.9', '/x'), npm('bad_host.example', '/y')]))).toEqual({
      domain: '',
      path: '/x',
    });
    const start = performance.now();
    banTarget(JSON.stringify([[`GET https ${'a.'.repeat(5000)} "/z`]]));
    expect(performance.now() - start).toBeLessThan(200);
  });

  it('finds nothing in an ssh line or bad data', () => {
    expect(banTarget(JSON.stringify([['Failed password for root from 192.0.2.7 port 22 ssh2']]))).toEqual({
      domain: '',
      path: '',
    });
    expect(banTarget('not json')).toEqual({ domain: '', path: '' });
    expect(banTarget(null)).toEqual({ domain: '', path: '' });
  });
});
