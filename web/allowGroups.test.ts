import { describe, expect, it } from 'vitest';
import type { AllowInfo } from '../shared/allowlist.ts';
import { type AllowEntry, groupEntries, hostChanges } from './allowGroups.ts';

const entry = (text: string, info: Partial<AllowInfo>, more: Partial<AllowEntry> = {}): AllowEntry => ({
  entry: text,
  info: {
    kind: 'public',
    version: 4,
    bits: 32,
    provider: null,
    asn: null,
    org: null,
    country: null,
    wide: false,
    ...info,
  },
  name: '',
  mine: false,
  comment: '',
  tags: [],
  on: [],
  ...more,
});
const ENTRIES = [
  entry('10.0.0.0/8', { kind: 'private' }),
  entry('104.16.0.0/13', { provider: 'Cloudflare', wide: true }),
  entry('198.51.100.1', { org: 'Example ISP' }),
  entry('198.51.100.2', {}, { name: 'Office' }),
  entry('198.51.100.3', {}, { mine: true, comment: 'Fibre box', tags: [{ id: 1, name: 'Family', color: 'cat-1' }] }),
];

describe('groupEntries', () => {
  it('groups, with the own addresses then the named ones first', () => {
    expect(groupEntries(ENTRIES, '').map((g) => [g.group, g.entries.map((e) => e.entry)])).toEqual([
      ['public', ['198.51.100.3', '198.51.100.2', '198.51.100.1']],
      ['local', ['10.0.0.0/8']],
      ['cloudflare', ['104.16.0.0/13']],
    ]);
  });
  it('searches addresses, names and owners', () => {
    const found = (search: string) => groupEntries(ENTRIES, search).flatMap((g) => g.entries.map((e) => e.entry));
    expect(found(' office ')).toEqual(['198.51.100.2']);
    expect(found('example')).toEqual(['198.51.100.1']);
    expect(found('fibre')).toEqual(['198.51.100.3']);
    expect(found('family')).toEqual(['198.51.100.3']);
    expect(found('nothing')).toEqual([]);
  });
});

describe('hostChanges', () => {
  const on = [
    { hostId: 1, jails: ['sshd'], all: true },
    { hostId: 2, jails: ['sshd'], all: false },
  ];
  it('leaves alone what was not touched, a partly allowed instance included', () => {
    expect(hostChanges(on, new Set([1, 2]), new Set())).toEqual({ addTo: [], removeFrom: [] });
  });
  it('adds and removes what was', () => {
    expect(hostChanges(on, new Set([2, 3]), new Set([1, 3]))).toEqual({ addTo: [3], removeFrom: [1] });
    // Unticked then ticked again: the missing jails are filled
    expect(hostChanges(on, new Set([1, 2]), new Set([2]))).toEqual({ addTo: [2], removeFrom: [] });
  });
});
