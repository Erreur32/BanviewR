import { createMemoryHistory } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { authStatusQuery } from './auth.ts';
import { queryClient, router } from './router.tsx';

// Where a page sends to, null when it opens. Without a window the router notes a redirect, it does not follow it
async function redirectOf(path: string, role: 'admin' | 'viewer') {
  queryClient.setQueryData(authStatusQuery.queryKey, { setupRequired: false, user: { role } } as never);
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  const { _serverResult: result } = router as unknown as { _serverResult?: { redirect?: Response } };
  return result?.redirect?.headers.get('Location') ?? null;
}

describe('moved pages', () => {
  it('sends the old admin addresses to the new ones, with their check', async () => {
    expect(await redirectOf('/admin/geoip', 'admin')).toBe('/external/geoip');
    expect(await redirectOf('/admin/cloudflare?check=5', 'admin')).toBe('/external/cloudflare?check=5');
    expect(await redirectOf('/external/cloudflare', 'admin')).toBeNull();
  });

  it('keeps the old address of the config templates', async () => {
    expect(await redirectOf('/library', 'admin')).toBe('/templates');
  });

  it('stays closed to the other roles', async () => {
    for (const path of ['/external/cloudflare', '/external/geoip', '/admin/cloudflare', '/admin/users'])
      expect(await redirectOf(path, 'viewer'), path).toBe('/');
  });
});
