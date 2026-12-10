import { describe, expect, it } from 'vitest';
import type { IgnoreOverview } from '../shared/fail2ban.ts';
import { allowInfo, compareAllowLists } from './allowlist.ts';
import type { Locate } from './geoip.ts';

// A GeoIP stand-in: OVH for 51.x, Google for 8.8.x
const locate: Locate = (ip) => {
  if (ip.startsWith('51.')) return { country: 'FR', asn: 16276, org: 'OVH SAS' };
  if (ip.startsWith('8.8.')) return { country: 'US', asn: 15169, org: 'Google LLC' };
  return null;
};

const overview = (jails: string[], entries: Record<string, string[]>): IgnoreOverview => ({
  jails,
  entries: Object.entries(entries).map(([entry, on]) => ({ entry, jails: on })),
  you: { ip: '', coveredBy: [] },
});

describe('allowInfo', () => {
  it('says what an entry is without asking anyone', () => {
    expect(allowInfo('127.0.0.1/8', locate)).toMatchObject({ kind: 'loopback', provider: null });
    expect(allowInfo('192.168.32.0/24', locate)).toMatchObject({ kind: 'private', version: 4, bits: 24 });
    expect(allowInfo('100.64.0.0/10', locate).kind).toBe('cgnat');
    expect(allowInfo('fd00::/8', locate).kind).toBe('ula');
    expect(allowInfo('fe80::1', locate).kind).toBe('linkLocal');
    expect(allowInfo('example.org', locate)).toMatchObject({ kind: 'dns', version: null });
    // Cloudflare from its published ranges, without any GeoIP file
    expect(allowInfo('104.16.0.0/13', locate)).toMatchObject({ kind: 'public', provider: 'Cloudflare', wide: true });
    expect(allowInfo('2606:4700::/32', locate).provider).toBe('Cloudflare');
    // Others from their AS number
    expect(allowInfo('51.15.0.1', locate)).toEqual({
      kind: 'public',
      version: 4,
      bits: 32,
      provider: 'OVHcloud',
      asn: 16276,
      org: 'OVH SAS',
      country: 'FR',
      wide: false,
    });
    // A network larger than a /16 that is not local
    expect(allowInfo('0.0.0.0/0', locate)).toMatchObject({ kind: 'public', wide: true });
    // A private network larger than its own range is not private any more
    expect(allowInfo('192.0.0.0/8', locate)).toMatchObject({ kind: 'public', wide: true });
  });
});

describe('compareAllowLists', () => {
  it('puts the instances side by side and says what to look at', () => {
    const result = compareAllowLists(
      [
        {
          hostId: 1,
          name: 'monitor',
          overview: overview(['sshd', 'nginx'], {
            '192.168.32.0/24': ['sshd', 'nginx'],
            '104.16.0.0/13': ['nginx'],
          }),
          error: null,
        },
        {
          hostId: 2,
          name: 'myoueb',
          overview: overview(['sshd'], { '192.168.0.0/16': ['sshd'], '10.0.0.0/8': ['sshd'] }),
          error: null,
        },
        { hostId: 3, name: 'off', overview: null, error: 'Agent not connected' },
      ],
      '192.168.32.10',
      locate,
    );
    expect(result.hosts).toEqual([
      { hostId: 1, name: 'monitor', jails: 2, error: null },
      { hostId: 2, name: 'myoueb', jails: 1, error: null },
      { hostId: 3, name: 'off', jails: 0, error: 'Agent not connected' },
    ]);
    expect(result.entries.find((e) => e.entry === '192.168.32.0/24')?.on).toEqual([
      { hostId: 1, jails: ['sshd', 'nginx'], all: true },
    ]);
    expect(result.entries.find((e) => e.entry === '104.16.0.0/13')?.on).toEqual([
      { hostId: 1, jails: ['nginx'], all: false },
    ]);
    // The reader is covered on both: by the /24 on one, by the /16 on the other
    expect(result.you).toEqual({ ip: '192.168.32.10', coveredOn: [1, 2], notCoveredOn: [] });
    expect(result.alerts).toEqual([
      // 192.168.32.0/24 is inside myoueb's /16: nothing missing there; 192.168.0.0/16 is wider than monitor's /24
      { kind: 'localPartial', entry: '10.0.0.0/8', hostIds: [1] },
      { kind: 'provider', entry: '104.16.0.0/13', hostIds: [1] },
      { kind: 'localPartial', entry: '192.168.0.0/16', hostIds: [1] },
    ]);
  });

  it('warns when the reader is allowed on some instances only, or nowhere', () => {
    const lists = [
      { hostId: 1, name: 'a', overview: overview(['sshd'], { '203.0.113.7': ['sshd'] }), error: null },
      { hostId: 2, name: 'b', overview: overview(['sshd'], {}), error: null },
    ];
    expect(compareAllowLists(lists, '203.0.113.7', locate).alerts).toEqual([
      { kind: 'youPartial', entry: '203.0.113.7', hostIds: [2] },
    ]);
    expect(compareAllowLists(lists, '198.51.100.1', locate).alerts).toEqual([
      { kind: 'youNowhere', entry: '198.51.100.1', hostIds: [1, 2] },
    ]);
  });
});
