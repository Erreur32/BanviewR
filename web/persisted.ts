import { useState } from 'react';

// A choice of a few values remembered in this browser (display mode, chart format).
// shortcut: per browser, not per account; move to the user preferences if people ask
// asked: what a link wants shown, before the remembered choice
export function usePersisted<T extends string>(key: string, allowed: readonly T[], fallback: T, asked?: T) {
  const [value, setValue] = useState<T>(() => {
    if (asked) return asked;
    try {
      const stored = localStorage.getItem(key);
      return allowed.find((v) => v === stored) ?? fallback;
    } catch {
      return fallback;
    }
  });
  const change = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Private window: the choice lasts for this page only
    }
  };
  return [value, change] as const;
}

// Notes a user closed (privacy notes, hints), remembered in this browser; Preferences shows them again
const NOTICE_PREFIX = 'bvr.notice.';

export function useDismissed(key: string | undefined) {
  const [closed, setClosed] = useState(() => {
    try {
      return key !== undefined && localStorage.getItem(NOTICE_PREFIX + key) === '1';
    } catch {
      return false;
    }
  });
  const close = () => {
    setClosed(true);
    try {
      if (key !== undefined) localStorage.setItem(NOTICE_PREFIX + key, '1');
    } catch {
      // Private window: closed for this page only
    }
  };
  return [closed, close] as const;
}

// Every closed note shown again; returns how many there were
export function showClosedNotices() {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(NOTICE_PREFIX));
    for (const k of keys) localStorage.removeItem(k);
    return keys.length;
  } catch {
    return 0;
  }
}
