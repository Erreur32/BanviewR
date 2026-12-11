import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearFaviconCache,
  extractIconHrefs,
  getFavicon,
  isBlockedAddress,
  isSameSite,
  normalizeDomain,
  toImageDataUri,
} from './favicons.ts';

afterEach(() => clearFaviconCache());

describe('site icons', () => {
  it('takes plain site names only', () => {
    expect(normalizeDomain(' Cloud.Example.FR. ')).toBe('cloud.example.fr');
    expect(normalizeDomain('192.168.1.10')).toBeNull();
    expect(normalizeDomain('example.fr:8080')).toBeNull();
    expect(normalizeDomain('example.fr/admin')).toBeNull();
    expect(normalizeDomain('')).toBeNull();
  });

  it('follows the same site only', () => {
    expect(isSameSite('cloud.lan.example.fr', 'home.example.fr')).toBe(true);
    expect(isSameSite('example.fr', 'home.example.fr')).toBe(true);
    expect(isSameSite('evil.com', 'home.example.fr')).toBe(false);
    expect(isSameSite('notexample.fr', 'home.example.fr')).toBe(false);
  });

  it('never reaches the machine itself, link-local or multicast', () => {
    for (const ip of [
      '127.0.0.1',
      '0.0.0.0',
      '169.254.169.254',
      '224.0.0.1',
      '::1',
      '::',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
    for (const ip of ['192.168.32.150', '10.0.0.1', '203.0.113.5', '2001:db8::1']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('reads the icons a page declares, best first', () => {
    const html = `<link rel="apple-touch-icon" href="/touch.png"><link rel="shortcut icon" href='/fav.png'><link rel="stylesheet" href="/s.css">`;
    expect(extractIconHrefs(html)).toEqual(['/fav.png', '/touch.png']);
  });

  it('keeps images only, SVG when declared', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]);
    expect(toImageDataUri({ status: 200, contentType: 'text/html', body: png })).toMatch(/^data:image\/png;base64,/);
    expect(toImageDataUri({ status: 200, contentType: 'text/html', body: Buffer.from('<html>') })).toBeNull();
    expect(toImageDataUri({ status: 404, contentType: 'image/png', body: png })).toBeNull();
    const svg = Buffer.from('<svg/>');
    expect(toImageDataUri({ status: 200, contentType: 'image/svg+xml', body: svg })).toMatch(/^data:image\/svg\+xml/);
  });

  it('fetches a site once, found or not', async () => {
    const resolve = vi.fn(async () => '');
    await Promise.all([getFavicon('a.example.fr', resolve), getFavicon('a.example.fr', resolve)]);
    expect(await getFavicon('a.example.fr', resolve)).toBe('');
    expect(resolve).toHaveBeenCalledOnce();
  });
});
