import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import type { HostRow } from '../../shared/hosts.ts';
import { errorText } from '../errors.ts';
import { ALL_HOSTS, hostsQuery, placeOf } from '../hosts.ts';
import { Picker } from './fields.tsx';
import { useHostLook } from './HostTag.tsx';
import type { IconName } from './NavIcon.tsx';
import { ErrorText, Page } from './ui.tsx';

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
  const id = useId();
  if (list.length < 2) return null;
  return (
    <label htmlFor={id} className="mx-3 mb-3 block text-xs text-muted">
      {t('nav.instance')}
      <Picker id={id} value={hostId} onChange={(e) => choose(Number(e.target.value))} className="mt-1 w-full">
        {list.map((host) => (
          <option key={host.id} value={host.id}>
            {host.name} · {t(`instances.place.${placeOf(host)}`)}
          </option>
        ))}
        <option value={ALL_HOSTS}>{t('nav.allInstances', { n: list.length })}</option>
      </Picker>
    </label>
  );
}

// Which machine the page is about: one small tab per machine with its colour (the one of its tag)
// note: what to say after its name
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
            title={t(`instances.place.${placeOf(host)}`)}
            onClick={() => onChange(host.id)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors ${chosen ? '' : 'border-border bg-bg1 hover:bg-bg2'}`}
            style={
              chosen ? { borderColor: color, background: `color-mix(in srgb, ${color} 18%, transparent)` } : undefined
            }
          >
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
            <span className={`max-w-48 truncate font-semibold ${chosen ? 'text-text' : 'text-muted'}`}>
              {host.name}
            </span>
            {note && <span className="text-muted text-xs">{note(host.id)}</span>}
          </button>
        );
      })}
    </div>
  );
}

// Content for the instance chosen in the sidebar, the global view included: it gets ALL_HOSTS and reads
// /api/all. children should key on hostId, to drop the state of the previous instance.
export function HostSwitch({ children }: Readonly<{ children: (hostId: number) => ReactNode }>) {
  const { t } = useTranslation();
  const { hosts, hostId } = useHost();
  return (
    <>
      <ErrorText>{hosts.error && errorText(t, hosts.error)}</ErrorText>
      {hostId !== undefined && children(hostId)}
    </>
  );
}

// A page about one instance. In the global view, one without `global` shows a tab per machine next to
// its title, one machine at a time.
export function HostPage({
  children,
  global = false,
  ...page
}: Readonly<{
  icon: IconName;
  title: string;
  intro?: string;
  global?: boolean;
  children: (hostId: number) => ReactNode;
}>) {
  const { list, hostId } = useHost();
  const [tab, setTab] = useState<number | null>(null);
  const oneByOne = hostId === ALL_HOSTS && !global;
  const shown = list.find((h) => h.id === tab) ?? list[0];
  return (
    <Page {...page} actions={oneByOne && <MachineTabs list={list} value={shown?.id} onChange={setTab} />}>
      <HostSwitch>{(chosen) => (oneByOne ? shown && children(shown.id) : children(chosen))}</HostSwitch>
    </Page>
  );
}
