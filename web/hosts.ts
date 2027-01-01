import { queryOptions, useQuery } from '@tanstack/react-query';
import type { HostRow } from '../shared/hosts.ts';
import { api } from './api.ts';

export const hostsQuery = queryOptions({
  queryKey: ['hosts'],
  queryFn: () => api.get<{ hosts: HostRow[] }>('/hosts'),
  // Each fetch starts a fail2ban client per instance on the server
  staleTime: 30_000,
});

// Where an instance's fail2ban runs: on the machine of this BanviewR, or behind an agent.
// i18n key under instances.place
export const placeOf = (host: Pick<HostRow, 'mode'>) => (host.mode === 'agent' ? 'agent' : 'local');

// Whether BanviewR may change this instance's fail2ban, role and read-only mode aside. An agent only
// bans, unbans and runs jail actions with AGENT_WRITE=true on its machine, and never loads blocklists.
// Config: jail settings and fail2ban's files, also AGENT_CONFIG=true there.
export function hostWritable(host: HostRow | undefined, what: 'bans' | 'blocklists' | 'config' = 'bans') {
  if (host?.mode !== 'agent') return true;
  if (host.agent?.write !== true) return false;
  if (what === 'config') return host.agent.configWrite;
  return what === 'bans' || host.agent.blocklists;
}

export function useHostWritable(hostId: number, what: 'bans' | 'blocklists' | 'config' = 'bans') {
  return hostWritable(
    useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId),
    what,
  );
}

// The global view stands in the place of an instance id: 0 is never a real one
export const ALL_HOSTS = 0;

// API prefix of an instance, or of the global view (/api/all, same answers over every instance)
export const hostBase = (hostId: number) => (hostId === ALL_HOSTS ? '/all' : `/hosts/${hostId}`);

// Route parameter of the address page: « all » reads better in a link than 0
export const hostParam = (hostId: number) => (hostId === ALL_HOSTS ? 'all' : String(hostId));
export const parseHostParam = (param: string) => (param === 'all' ? ALL_HOSTS : Number(param));

// In the global view, jails are named `<instance>/<jail>` (jail names cannot hold a slash):
// the jail fail2ban knows, for an action on that instance
export const plainJail = (name: string) => name.slice(name.lastIndexOf('/') + 1);

// The instance and jail behind a name, for a link; null when its instance is gone
export function jailTarget(name: string, hostId: number, hosts: Pick<HostRow, 'id' | 'name'>[]) {
  if (hostId !== ALL_HOSTS) return { hostId, jail: name };
  const jail = plainJail(name);
  const owner = hosts.find((h) => h.name === name.slice(0, -jail.length - 1));
  return owner ? { hostId: owner.id, jail } : null;
}
