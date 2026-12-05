import { describe, expect, it } from 'vitest';
import { healthUrl } from './healthcheck.mjs';

describe('healthUrl', () => {
  it('uses the bind address, not always loopback', () => {
    expect(healthUrl({ HOST: '192.168.32.206', PORT: '3025' })).toBe('http://192.168.32.206:3025/api/health');
  });

  it('reaches a wildcard bind on loopback', () => {
    expect(healthUrl({ HOST: '0.0.0.0', PORT: '8080' })).toBe('http://127.0.0.1:8080/api/health');
    expect(healthUrl({ HOST: '::', PORT: '8080' })).toBe('http://127.0.0.1:8080/api/health');
  });

  it('brackets an IPv6 address', () => {
    expect(healthUrl({ HOST: '::1', PORT: '3025' })).toBe('http://[::1]:3025/api/health');
  });

  it('falls back to the image defaults', () => {
    expect(healthUrl({})).toBe('http://127.0.0.1:3025/api/health');
  });
});
