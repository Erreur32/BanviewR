import { useNavigate, useParams } from '@tanstack/react-router';
import type { TabPath } from './linkSearch.ts';

// The tab a page shows is the end of its address (/allowlist/public): it can be linked, bookmarked, and
// the browser's back button returns to it. fallback: when the address names none
export function useTab<T extends string>(page: TabPath, tabs: readonly T[], fallback: T) {
  const asked = useParams({ strict: false }).tab;
  const navigate = useNavigate();
  const tab = tabs.find((t) => t === asked) ?? fallback;
  return [tab, (next: T) => navigate({ to: `${page}/{-$tab}`, params: { tab: next } })] as const;
}
