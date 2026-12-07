import { queryOptions, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { HealthResult } from '../shared/api.ts';
import type { AuthStatus, UserInfo } from '../shared/auth.ts';
import { api } from './api.ts';
import { formatDateTime } from './dates.ts';

export const authStatusQuery = queryOptions({
  queryKey: ['auth', 'status'],
  queryFn: () => api.get<AuthStatus>('/auth/status'),
  staleTime: 60_000,
});

export const healthQuery = queryOptions({
  queryKey: ['health'],
  queryFn: () => api.get<HealthResult>('/health'),
  staleTime: 60_000,
});

// READ_ONLY=true on the server: nothing may change fail2ban, whatever the role
export const useReadOnly = () => useQuery(healthQuery).data?.readOnly ?? false;

// Whether this user may act on fail2ban here: their role allows it and the server is not read-only.
// minRole: operator for bans and jails, admin for blocklists.
export function useCanChangeFail2ban(minRole: 'operator' | 'admin' = 'operator') {
  const { role } = useCurrentUser();
  const readOnly = useReadOnly();
  const allowed = minRole === 'admin' ? role === 'admin' : role !== 'viewer';
  return allowed && !readOnly;
}

// Inside the app layout the status is already loaded and has a user
export function useCurrentUser() {
  const { data } = useSuspenseQuery(authStatusQuery);
  if (!data.user) throw new Error('useCurrentUser outside the signed-in layout');
  return data.user;
}

// Formats API dates in the signed-in user's time zone and language
export function useFormatDateTime() {
  const { i18n } = useTranslation();
  const { timezone } = useCurrentUser();
  return (iso: string | null) => formatDateTime(iso, timezone, i18n.language);
}

// After setup or sign-in: store the new user and open the app, on the page asked for if any
// (next is already checked by returnSearch on the route)
export function useSignedIn(next?: string) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return ({ user }: { user: UserInfo }) => {
    queryClient.setQueryData(authStatusQuery.queryKey, { ok: true, setupRequired: false, user });
    navigate({ href: next ?? '/' });
  };
}
