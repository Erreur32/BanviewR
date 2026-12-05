import { describe, expect, it } from 'vitest';
import { flagUrl } from './IpOrigin.tsx';

describe('country flags', () => {
  it('finds the bundled SVG of a country, whatever the case', () => {
    expect(flagUrl('FR')).toMatch(/fr\.svg/);
    expect(flagUrl('us')).toMatch(/us\.svg/);
    expect(flagUrl('ZZ')).toBeUndefined();
  });
});
