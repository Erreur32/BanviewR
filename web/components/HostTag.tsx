import { useQuery } from '@tanstack/react-query';
import { hostsQuery } from '../hosts.ts';

// One colour per instance, the same on every page of the global view: its rank among the
// instances, over the six series colours of the theme
export function useHostLook() {
  const list = useQuery(hostsQuery).data?.hosts ?? [];
  const ids = list.map((h) => h.id).sort((a, b) => a - b);
  return (hostId: number) => {
    const rank = ids.indexOf(hostId);
    const host = list.find((h) => h.id === hostId);
    return {
      name: host?.name ?? `#${hostId}`,
      color: rank < 0 ? 'var(--color-cat-other)' : `var(--color-cat-${(rank % 6) + 1})`,
    };
  };
}

export function HostTag({ hostId }: Readonly<{ hostId: number }>) {
  const look = useHostLook()(hostId);
  return (
    <span
      className="inline-flex max-w-40 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs"
      style={{ borderColor: look.color, color: look.color }}
      title={look.name}
    >
      <span className="size-2 shrink-0 rounded-full" style={{ background: look.color }} aria-hidden />
      <span className="truncate">{look.name}</span>
    </span>
  );
}

// A jail of the global view is named "instance/jail": the instance as its tag, then the jail
export function JailWithHost({ name }: Readonly<{ name: string }>) {
  const list = useQuery(hostsQuery).data?.hosts ?? [];
  const cut = name.lastIndexOf('/');
  const host = cut < 0 ? undefined : list.find((h) => h.name === name.slice(0, cut));
  if (!host) return <>{name}</>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <HostTag hostId={host.id} />
      {name.slice(cut + 1)}
    </span>
  );
}

// Several "instance/jail" names: one tag per instance, its jails after it
export function JailsByHost({ names }: Readonly<{ names: string[] }>) {
  const list = useQuery(hostsQuery).data?.hosts ?? [];
  const groups = new Map<string, { hostId?: number; jails: string[] }>();
  for (const name of names) {
    const cut = name.lastIndexOf('/');
    const host = cut < 0 ? undefined : list.find((h) => h.name === name.slice(0, cut));
    const key = host ? String(host.id) : '';
    const group = groups.get(key) ?? { hostId: host?.id, jails: [] };
    group.jails.push(host ? name.slice(cut + 1) : name);
    groups.set(key, group);
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {[...groups].map(([key, g]) => (
        <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {g.hostId !== undefined && <HostTag hostId={g.hostId} />}
          {g.jails.join(', ')}
        </span>
      ))}
    </span>
  );
}
