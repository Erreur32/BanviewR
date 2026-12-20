import { describe, expect, it } from 'vitest';
import { brandOf, logoPath } from './providers.ts';

describe('brandOf', () => {
  it('knows Cloudflare without a GeoIP file, the others by AS number', () => {
    const cloudflare = brandOf({ provider: 'Cloudflare', asn: null });
    expect(cloudflare && logoPath(cloudflare)).toMatch(/^M/i);
    expect(brandOf({ provider: 'OVHcloud', asn: 16276 })?.logo).toBe('ovh');
    // No free logo for Free: its initial on its colour
    const free = brandOf({ provider: null, asn: 12322 });
    expect(free).toMatchObject({ letter: 'F' });
    expect(free && logoPath(free)).toBeNull();
  });
  it('says nothing of an unknown one', () => {
    expect(brandOf({ provider: null, asn: 64500 })).toBeNull();
    expect(brandOf({ provider: null, asn: null })).toBeNull();
  });
});
