import type { ReactNode } from 'react';
import { HostTag } from './HostTag.tsx';
import { QueryStatus } from './QueryStatus.tsx';
import { Loading, Notice } from './ui.tsx';

// For a page that asks each machine on its own and shows one or several of them together

type MachineQuery = { isPending: boolean; isFetching: boolean; error: Error | null; refetch: () => unknown };

// The queries of every machine, as the one the refresh button takes
export const together = (queries: MachineQuery[]) => ({
  isFetching: queries.some((q) => q.isFetching),
  refetch: () => Promise.all(queries.map((q) => q.refetch())),
});

// One machine: its query as anywhere else. Several: those that failed by name, and a wait for the others
export function MachinesStatus({ hostIds, queries }: Readonly<{ hostIds: number[]; queries: MachineQuery[] }>) {
  const [only] = queries;
  if (queries.length === 1 && only) return <QueryStatus query={only} />;
  return (
    <>
      {hostIds.map((id, i) => {
        const query = queries[i];
        return (
          query?.error && (
            <div key={id} className="flex flex-wrap items-center gap-2">
              <HostTag hostId={id} />
              <QueryStatus query={query} />
            </div>
          )
        );
      })}
      {queries.some((q) => q.isPending) && <Loading />}
    </>
  );
}

// A notice about some of the machines, named when several are shown
export function MachinesNotice({
  hostIds,
  several,
  tone,
  children,
}: Readonly<{ hostIds: number[]; several: boolean; tone?: 'accent'; children: ReactNode }>) {
  if (hostIds.length === 0) return null;
  return (
    <Notice tone={tone}>
      {several && (
        <span className="mb-1 flex flex-wrap gap-1.5">
          {hostIds.map((id) => (
            <HostTag key={id} hostId={id} />
          ))}
        </span>
      )}
      {children}
    </Notice>
  );
}
