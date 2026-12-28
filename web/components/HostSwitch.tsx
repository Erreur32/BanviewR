import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import type { HostRow } from '../../shared/hosts.ts';
import { errorText } from '../errors.ts';
import { ALL_HOSTS, hostsQuery, placeOf } from '../hosts.ts';
import { useHostLook } from './HostTag.tsx';
import { ErrorText } from './ui.tsx';

const HOST_KEY = 'bvr.host';

function storedHost() {
  try {
    const value = Number(localStorage.getItem(HOST_KEY));
    return Number.isInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

// One instance, or the global view, chosen for the whole app and remembered in this browser
const useChosenHost = create<{ chosen: number | null; choose: (id: number) => void }>((set) => ({
  chosen: storedHost(),
  choose: (chosen) => {
    set({ chosen });
    try {
      localStorage.setItem(HOST_KEY, String(chosen));
    } catch {
      // Private window: the choice lasts for this page only
    }
  },
}));

export function useHost() {
  const hosts = useQuery(hostsQuery);
  const { chosen, choose } = useChosenHost();
  const list = hosts.data?.hosts ?? [];
  // The server lists the machine BanviewR runs on first: the default, and the fallback for a
  // removed instance. The global view needs at least two instances.
  const valid = chosen === ALL_HOSTS ? list.length > 1 : list.some((h) => h.id === chosen);
  const hostId = valid ? (chosen as number) : list[0]?.id;
  return { hosts, list, hostId, choose };
}

// Instance picker of the sidebar, shown only when there is a choice
export function HostPicker() {
  const { t } = useTranslation();
  const { list, hostId, choose } = useHost();
  if (list.length < 2) return null;
  return (
    <label className="mx-3 mb-3 block text-xs text-muted">
      {t('nav.instance')}
      <select
        value={hostId}
        onChange={(e) => choose(Number(e.target.value))}
        className="mt-1 w-full rounded-md border border-border bg-bg0 px-2 py-1.5 text-sm text-text outline-none focus:border-accent"
      >
        {list.map((host) => (
          <option key={host.id} value={host.id}>
            {host.name} · {t(`instances.place.${placeOf(host)}`)}
          </option>
        ))}
        <option value={ALL_HOSTS}>{t('nav.allInstances', { n: list.length })}</option>
      </select>
    </label>
  );
}

// Which machine the page is about: large tabs in the colour of each machine (the one of its tag), the
// chosen one filled. Not the underlined Tabs, which the pages use for their own parts just below
// note: what to say under its name, instead of where it runs
export function MachineTabs({
  list,
  value,
  onChange,
  note,
}: Readonly<{
  list: HostRow[];
  value: number | undefined;
  onChange: (id: number) => void;
  note?: (id: number) => ReactNode;
}>) {
  const { t } = useTranslation();
  const lookOf = useHostLook();
  return (
    <div role="tablist" aria-label={t('nav.instance')} className="flex flex-wrap gap-2">
      {list.map((host) => {
        const { color } = lookOf(host.id);
        const chosen = host.id === value;
        return (
          <button
            key={host.id}
            type="button"
            role="tab"
            aria-selected={chosen}
            onClick={() => onChange(host.id)}
            className={`flex min-w-40 items-center gap-3 rounded-lg border-2 px-4 py-2.5 text-left transition-colors ${chosen ? '' : 'border-border bg-bg1 hover:bg-bg2'}`}
            style={
              chosen ? { borderColor: color, background: `color-mix(in srgb, ${color} 18%, transparent)` } : undefined
            }
          >
            <span className="size-3 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className={`truncate font-semibold ${chosen ? 'text-text' : 'text-muted'}`}>{host.name}</span>
              <span className="text-xs text-muted">{note?.(host.id) ?? t(`instances.place.${placeOf(host)}`)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// Per-instance pages render for the instance chosen in the sidebar.
// children should key on hostId, to drop the state of the previous instance.
// In the global view, a page with `global` gets ALL_HOSTS (its data comes from /api/all);
// the others show one tab per instance, one instance at a time.
export function HostSwitch({
  children,
  global = false,
}: {
  children: (hostId: number) => ReactNode;
  global?: boolean;
}) {
  const { t } = useTranslation();
  const { hosts, list, hostId } = useHost();
  const [tab, setTab] = useState<number | null>(null);
  if (hostId === ALL_HOSTS && !global) {
    const shown = list.find((h) => h.id === tab) ?? list[0];
    return (
      <div className="space-y-4">
        <MachineTabs list={list} value={shown?.id} onChange={setTab} />
        {shown && children(shown.id)}
      </div>
    );
  }
  return (
    <>
      <ErrorText>{hosts.error && errorText(t, hosts.error)}</ErrorText>
      {hostId !== undefined && children(hostId)}
    </>
  );
}
