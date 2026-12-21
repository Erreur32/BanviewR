import { describe, expect, it } from 'vitest';
import { MANUAL_MAX } from '../../shared/blocklists.ts';
import { alreadyGone, createSet } from './local.ts';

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

// Removing what is not there is the normal case; anything else must not pass for done
describe('alreadyGone', () => {
  it.each([
    'ipset v7.19: The set with the given name does not exist',
    'iptables: Bad rule (does a matching rule exist in that chain?).',
    "iptables v1.8.9 (nf_tables): Set bvr-3 doesn't exist.",
    'iptables: No chain/target/match by that name.',
    "ip6tables v1.8.9 (legacy): can't initialize ip6tables table `filter': Table does not exist (do you need to insmod?)",
  ])('takes "%s" as already gone', (stderr) => {
    expect(alreadyGone(stderr)).toBe(true);
  });

  it.each([
    'ipset v7.19: Set cannot be destroyed: it is in use by a kernel component',
    'Another app is currently holding the xtables lock. Perhaps you want to use the -w option?',
    "iptables v1.8.9 (legacy): can't initialize iptables table `filter': Permission denied",
    '',
  ])('takes "%s" as a real failure', (stderr) => {
    expect(alreadyGone(stderr)).toBe(false);
  });
});
