// Color theme of the interface, remembered in this browser like the language.
// The palettes live in index.css (html[data-theme]); blue is the default and needs no attribute
export const THEMES = ['blue', 'indigo', 'teal', 'graphite'] as const;
export type Theme = (typeof THEMES)[number];
const THEME_KEY = 'bvr.theme';

// Swatches shown in Preferences: background, strong accent, accent (same values as index.css)
export const THEME_SWATCHES: Record<Theme, readonly string[]> = {
  blue: ['#111927', '#2f6fe0', '#5b9bff'],
  indigo: ['#151225', '#6b57e6', '#a594ff'],
  teal: ['#0d1c1c', '#2bb8a8', '#34d1bf'],
  graphite: ['#161b22', '#1f6feb', '#58a6ff'],
};

export function parseTheme(value: string | null | undefined): Theme {
  return THEMES.find((theme) => theme === value) ?? 'blue';
}

export function storedTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return 'blue';
  }
}

export function applyTheme(theme: Theme) {
  if (theme === 'blue') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private window: the theme lasts for this page only
  }
}
