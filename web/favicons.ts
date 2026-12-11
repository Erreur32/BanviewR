import { queryOptions } from '@tanstack/react-query';
import { api } from './api.ts';

// Whether the server fetches the icons of the sites in the ban history (off by default)
export const faviconsQuery = queryOptions({
  queryKey: ['favicons'],
  queryFn: () => api.get<{ enabled: boolean }>('/favicons').then((r) => r.enabled),
  staleTime: 10 * 60_000,
});

// One site's icon, asked once per page load: the server keeps it a week
export const faviconQuery = (domain: string) =>
  queryOptions({
    queryKey: ['favicons', domain],
    queryFn: () =>
      api.get<{ dataUri: string | null }>(`/favicons/${encodeURIComponent(domain)}`).then((r) => r.dataUri),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
