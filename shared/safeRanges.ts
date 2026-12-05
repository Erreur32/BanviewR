import { z } from 'zod';

// Addresses that are almost never worth banning: banning them breaks the site or the machine for
// everyone (a CDN in front of it, the DNS it resolves with, the crawlers that index it). Only ranges
// their owners publish (cloudflare.com/ips, developers.google.com/search/apis/ipranges, bing.com/
// toolbox/bingbot.json), checked locally: no address is sent anywhere to look this up. Let's Encrypt
// is not here on purpose: it validates from addresses it does not publish.
export const SAFE_RANGES = {
  cloudflare: {
    kind: 'cdn',
    ranges: [
      '173.245.48.0/20',
      '103.21.244.0/22',
      '103.22.200.0/22',
      '103.31.4.0/22',
      '141.101.64.0/18',
      '108.162.192.0/18',
      '190.93.240.0/20',
      '188.114.96.0/20',
      '197.234.240.0/22',
      '198.41.128.0/17',
      '162.158.0.0/15',
      '104.16.0.0/13',
      '104.24.0.0/14',
      '172.64.0.0/13',
      '131.0.72.0/22',
      '2400:cb00::/32',
      '2606:4700::/32',
      '2803:f800::/32',
      '2405:b500::/32',
      '2405:8100::/32',
      '2a06:98c0::/29',
      '2c0f:f248::/32',
    ],
  },
  cloudflareDns: { kind: 'dns', ranges: ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'] },
  googleDns: { kind: 'dns', ranges: ['8.8.8.8', '8.8.4.4', '2001:4860:4860::8888', '2001:4860:4860::8844'] },
  quad9: { kind: 'dns', ranges: ['9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9'] },
  googlebot: { kind: 'crawler', ranges: ['66.249.64.0/19', '2001:4860:4801::/48'] },
  bingbot: {
    kind: 'crawler',
    ranges: ['157.55.39.0/24', '207.46.13.0/24', '40.77.167.0/24', '40.77.188.0/22', '199.30.24.0/23'],
  },
} as const;

export const safeRangeId = z.enum(Object.keys(SAFE_RANGES) as [keyof typeof SAFE_RANGES]);
export type SafeRangeId = z.infer<typeof safeRangeId>;
export const safeKind = (id: SafeRangeId) => SAFE_RANGES[id].kind;
