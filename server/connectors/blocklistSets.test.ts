import { describe, expect, it } from 'vitest';
import { MANUAL_MAX } from '../../shared/blocklists.ts';
import { createSet } from './local.ts';

const maxelem = (args: string[]) => Number(args[args.indexOf('maxelem') + 1]);
const ipv4 = { suffix: '', family: 'inet', tables: 'iptables', label: 'IPv4' } as const;

describe('createSet', () => {
  // Made empty by a first manual entry: the set must take every entry the list accepts
  it('leaves room for a full manual list', () => {
    expect(maxelem(createSet(ipv4, 'bvr-1', 0))).toBeGreaterThanOrEqual(MANUAL_MAX);
  });

  it('grows with a larger downloaded list', () => {
    expect(maxelem(createSet(ipv4, 'bvr-2', 250_000))).toBe(250_000);
  });
});
