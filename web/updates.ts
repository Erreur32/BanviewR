import { queryOptions } from '@tanstack/react-query';
import type { UpdateStatus } from '../shared/updates.ts';
import { api } from './api.ts';

// Admins only (the server refuses the others); the server asks GitHub, never the browser
export const updatesQuery = queryOptions({
  queryKey: ['updates'],
  queryFn: () => api.get<{ status: UpdateStatus }>('/updates').then((r) => r.status),
  staleTime: 10 * 60_000,
  refetchInterval: 60 * 60_000,
});

// The banner, closed for one version: a newer one shows it again
export const DISMISS_KEY = 'bvr.update.dismissed';
