import { describe, expect, it } from 'vitest';
import { SAFE_RANGES } from '../shared/safeRanges.ts';
import { ipRange } from './ipRange.ts';
import { riskyBanOf, safeRangeOf } from './safeRanges.ts';

describe('safeRangeOf', () => {
  it('parses every published range', () => {
    for (const { ranges } of Object.values(SAFE_RANGES)) for (const r of ranges) expect(ipRange(r), r).not.toBeNull();
  });

  it('names the narrowest range an address falls in', () => {
    expect(safeRangeOf('66.249.66.1')).toBe('googlebot');
    expect(safeRangeOf('104.16.1.1')).toBe('cloudflare');
    expect(safeRangeOf('2606:4700:4700::1111')).toBe('cloudflareDns');
    expect(safeRangeOf('8.8.8.8')).toBe('googleDns');
    expect(safeRangeOf('203.0.113.7')).toBeNull();
    expect(safeRangeOf('not an ip')).toBeNull();
  });
});

describe('riskyBanOf', () => {
  it("leaves Cloudflare's Workers out, not its proxy nor a network that holds both", () => {
    expect(riskyBanOf('2a06:98c0:3600::103')).toBeNull();
    expect(riskyBanOf('2a06:98c0:3600::104')).toBe('cloudflare');
    expect(riskyBanOf('2a06:98c0::/29')).toBe('cloudflare');
    expect(riskyBanOf('8.8.8.8')).toBe('googleDns');
    // Still never sent to Cloudflare's own list
    expect(safeRangeOf('2a06:98c0:3600::103')).toBe('cloudflare');
  });
});
