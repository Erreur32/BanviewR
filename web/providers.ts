import type { AllowInfo } from '../shared/allowlist.ts';
import LOGOS from './providerLogos.json' with { type: 'json' };

// Logos from simple-icons (CC0), copied here: nothing is fetched. A brand without one there (Free,
// Microsoft, AWS...) shows its initial on its colour.
export type Brand = { color: string; logo?: keyof typeof LOGOS; letter?: string };

const CLOUDFLARE: Brand = { color: '#f38020', logo: 'cloudflare' };
const GOOGLE: Brand = { color: '#4285f4', logo: 'google' };
const AMAZON: Brand = { color: '#c45500', letter: 'A' };
const AKAMAI: Brand = { color: '#0096d6', logo: 'akamai' };
const FREE: Brand = { color: '#cd1e25', letter: 'F' };

// By AS number: the organisation's name changes from one GeoIP file to the next
const BRANDS: Record<number, Brand> = {
  13335: CLOUDFLARE,
  209242: CLOUDFLARE,
  15169: GOOGLE,
  396982: { color: '#4285f4', logo: 'googlecloud' },
  16509: AMAZON,
  14618: AMAZON,
  8075: { color: '#0067b8', letter: 'M' },
  16276: { color: '#123f6d', logo: 'ovh' },
  24940: { color: '#d50c2d', logo: 'hetzner' },
  14061: { color: '#0080ff', logo: 'digitalocean' },
  63949: AKAMAI,
  20940: AKAMAI,
  16625: AKAMAI,
  54113: { color: '#ff282d', logo: 'fastly' },
  31898: { color: '#c74634', letter: 'O' },
  12876: { color: '#4f0599', logo: 'scaleway' },
  32934: { color: '#0467df', logo: 'meta' },
  8560: { color: '#003d8f', logo: 'ionos' },
  29222: { color: '#0098ff', logo: 'infomaniak' },
  // Internet providers
  12322: FREE,
  51207: FREE,
  3215: { color: '#ff7900', logo: 'orange' },
  15557: { color: '#e2001a', letter: 'S' },
  5410: { color: '#009dcc', letter: 'B' },
  3303: { color: '#0048aa', letter: 'S' },
  3320: { color: '#e20074', logo: 'deutschetelekom' },
  3209: { color: '#e60000', logo: 'vodafone' },
};

export function brandOf({ provider, asn }: Pick<AllowInfo, 'provider' | 'asn'>): Brand | null {
  // Known from its published ranges, with or without a GeoIP file
  if (provider === 'Cloudflare') return CLOUDFLARE;
  return (asn !== null && BRANDS[asn]) || null;
}

export const logoPath = ({ logo }: Brand) => (logo ? LOGOS[logo] : null);
