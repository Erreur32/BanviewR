import { describe, expect, it } from 'vitest';
import { parseTheme, THEME_SWATCHES, THEMES } from './theme.ts';

describe('color theme', () => {
  it('falls back to blue for a missing or unknown value', () => {
    expect(parseTheme(null)).toBe('blue');
    expect(parseTheme('pink')).toBe('blue');
    expect(parseTheme('teal')).toBe('teal');
  });

  it('has swatches for every theme', () => {
    for (const theme of THEMES) expect(THEME_SWATCHES[theme]).toHaveLength(3);
  });
});
