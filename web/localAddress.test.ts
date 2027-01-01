import { expect, it } from 'vitest';
import { allowInfo } from '../server/allowlist.ts';
import { localKind } from './localAddress.ts';

it('agrees with the server on both sides of every local range', () => {
  const ips = ['127.0.0.1', '10.1.2.3', '11.0.0.1', '172.15.0.1', '172.16.0.1', '172.31.9.9', '172.32.0.1'];
  ips.push('192.168.1.5', '192.169.0.1', '169.254.1.1', '100.63.0.1', '100.64.0.1', '100.127.0.1', '100.128.0.1');
  ips.push('::1', '::2', 'fe80::1', 'febf::1', 'fec0::1', 'fc00::1', 'fd12:3456::1', 'fe00::1', '2001:db8::1');
  for (const ip of ips) {
    const { kind } = allowInfo(ip, () => null);
    expect([ip, localKind(ip)]).toEqual([ip, kind === 'public' ? null : kind]);
  }
});
