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
    expect(result.you.map((y) => [y.hostId, y.state])).toEqual([
      [1, 'safe'],
      [2, 'safe'],
    ]);
    // Cloudflare's proxies belong there, and a local network missing somewhere is nobody's problem
    expect(result.alerts).toEqual([]);
  });

  it('warns about whole operators and very large ranges, not about one rented server', () => {
    const held = { '51.15.0.0/18': ['sshd'], '51.15.0.1': ['sshd'], '60.0.0.0/8': ['sshd'], '104.16.0.0/13': ['sshd'] };
    const lists = [{ hostId: 1, name: 'a', overview: overview(['sshd'], held), error: null }];
    expect(compareAllowLists(lists, '192.168.1.5', locate).alerts).toEqual([
      { kind: 'provider', entry: '51.15.0.0/18', hostIds: [1] },
      { kind: 'wide', entry: '60.0.0.0/8', hostIds: [1] },
    ]);
  });
});

describe('a range larger than Cloudflare', () => {
  // 172.64.0.0 is Cloudflare's, the /10 around it holds much more than its 172.64.0.0/13
  const cloudflareFirst: Locate = (ip) =>
    ip === '172.64.0.0' ? { country: 'US', asn: 13335, org: 'Cloudflare' } : null;

  it('is not taken for Cloudflare, and raises the alert of a very large range', () => {
    const held = {
      '0.0.0.0/0': ['sshd'],
      '104.0.0.0/8': ['sshd'],
      '172.64.0.0/10': ['sshd'],
      '172.64.0.0/13': ['sshd'],
    };
    const lists = [{ hostId: 1, name: 'a', overview: overview(['sshd'], held), error: null }];
    expect(allowInfo('0.0.0.0/0', cloudflareFirst).provider).toBeNull();
    expect(allowInfo('172.64.0.0/13', cloudflareFirst).provider).toBe('Cloudflare');
    expect(compareAllowLists(lists, '192.168.1.5', cloudflareFirst).alerts).toEqual([
      { kind: 'wide', entry: '0.0.0.0/0', hostIds: [1] },
      { kind: 'wide', entry: '104.0.0.0/8', hostIds: [1] },
      { kind: 'wide', entry: '172.64.0.0/10', hostIds: [1] },
    ]);
  });
});

describe('is the reader safe', () => {
  const HOME = '203.0.113.7';
  const lists = (remote: Record<string, string[]>) => [
    { hostId: 1, name: 'here', overview: overview(['sshd'], {}), error: null },
    {
      hostId: 2,
      name: 'lan',
      overview: overview(['sshd', 'web'], { '192.168.1.0/24': ['sshd', 'web'], '192.168.0.0/16': ['sshd', 'web'] }),
      error: null,
      agentIp: '192.168.1.9',
    },
    { hostId: 3, name: 'far', overview: overview(['sshd', 'web'], remote), error: null, agentIp: '198.51.100.20' },
  ];
  const you = (remote: Record<string, string[]>, mine: boolean, caller = '192.168.1.5') =>
    compareAllowLists(lists(remote), caller, locate, mine ? [{ entry: HOME, name: 'Home', mine: true }] : []).you;

  it('judges a remote machine on the public address, never on the local one', () => {
    expect(you({ [HOME]: ['sshd', 'web'] }, true)[2]).toEqual({
      hostId: 3,
      remote: true,
      state: 'safe',
      addresses: [{ address: HOME, allowed: true, needed: true }],
      suggest: null,
    });
    // Nobody said which public address is theirs: not a warning, a question
    expect(you({ [HOME]: ['sshd', 'web'] }, false)[2]).toMatchObject({ state: 'unknown', suggest: null });
  });

  it('wants every jail covered', () => {
    expect(you({ [HOME]: ['sshd'] }, true)[2]).toMatchObject({ state: 'exposed', suggest: HOME });
    // Two entries may share the work
    expect(you({ [HOME]: ['sshd'], '203.0.113.0/24': ['web'] }, true)[2]?.state).toBe('safe');
  });

  it('offers the network another instance already allows, the closest one', () => {
    const [here, lan] = you({}, true);
    expect(here).toMatchObject({ remote: false, state: 'exposed', suggest: '192.168.1.0/24' });
    // The public address is shown on a local machine, it does not count against it
    expect(lan).toMatchObject({ state: 'safe', suggest: null });
    expect(lan?.addresses[1]).toEqual({ address: HOME, allowed: false, needed: false });
  });

  it('sees a reader coming from the Internet the same way everywhere', () => {
    expect(you({ [HOME]: ['sshd', 'web'] }, false, HOME).map((y) => [y.remote, y.state])).toEqual([
      [false, 'exposed'],
      [false, 'exposed'],
      [false, 'safe'],
    ]);
  });
});
