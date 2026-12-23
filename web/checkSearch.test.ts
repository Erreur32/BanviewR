import { describe, expect, it } from 'vitest';
import { checkSearch } from './checkSearch.ts';

describe('checkSearch', () => {
  it('keeps the instance whose check must open, and nothing else', () => {
    expect(checkSearch({ check: 8, other: 1 })).toEqual({ check: 8 });
    for (const check of [undefined, 0, -1, 1.5, 'x', '8', null]) expect(checkSearch({ check })).toEqual({});
  });
});
