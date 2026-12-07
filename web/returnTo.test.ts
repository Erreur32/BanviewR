import { describe, expect, it } from 'vitest';
import { returnSearch, safeReturnPath } from './returnTo.ts';

describe('safeReturnPath', () => {
  it('keeps a path of the app, with its query and hash', () => {
    expect(safeReturnPath('/config')).toBe('/config');
    expect(safeReturnPath('/hosts/1/ips/203.0.113.5')).toBe('/hosts/1/ips/203.0.113.5');
    expect(safeReturnPath('/stats?days=7#map')).toBe('/stats?days=7#map');
  });

  it('refuses anything that could leave the app', () => {
    for (const raw of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      'javascript:alert(1)',
      'config',
      '',
    ]) {
      expect(safeReturnPath(raw)).toBeUndefined();
    }
  });

  it('refuses the sign-in pages themselves, the dashboard and odd input', () => {
    for (const raw of ['/login', '/login?next=/config', '/setup', '/change-password', '/']) {
      expect(safeReturnPath(raw)).toBeUndefined();
    }
    expect(safeReturnPath('/loginx')).toBe('/loginx');
    expect(safeReturnPath(42)).toBeUndefined();
    expect(safeReturnPath(`/${'a'.repeat(2000)}`)).toBeUndefined();
  });
});

describe('returnSearch', () => {
  it('drops an unsafe next instead of failing the page', () => {
    expect(returnSearch({ next: '/firewall' })).toEqual({ next: '/firewall' });
    expect(returnSearch({ next: '//evil.example' })).toEqual({});
    expect(returnSearch({})).toEqual({});
  });
});
