import { useQuery } from '@tanstack/react-query';
import type { BanStats } from '../shared/fail2ban.ts';
import { api } from './api.ts';
import { jailColors } from './components/charts.tsx';
import { useHost } from './components/HostSwitch.tsx';
import { hostBase } from './hosts.ts';

// A colour follows its jail, never the page or the period: the palette goes to the busiest jails of the
// last year on the instance shown, the names given here only fill in what the year has not seen yet.
// shortcut: the busiest of the year can change and move a colour, rarely; pin colours per jail if it bothers
// forHost: the instance a block shows, when the page lists every instance one under the other
export function useJailColors(names: Iterable<string>, forHost?: number) {
  const { hostId: chosen } = useHost();
  const hostId = forHost ?? chosen;
  const ranking = useQuery({
    queryKey: ['hosts', hostId, 'jailRanking'],
    queryFn: () => api.get<{ stats: BanStats }>(`${hostBase(hostId as number)}/stats?days=365&slots=false`),
    enabled: hostId !== undefined,
    staleTime: 5 * 60_000,
  });
  return jailColors(ranking.data?.stats.topJails.map((j) => j.jail) ?? [], names);
}
