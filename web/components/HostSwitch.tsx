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
// all: a first tab for every machine together. note: what to say after a machine's name
export function MachineTabs({
  list,
  value,
  onChange,
  all = false,
  note,
}: Readonly<{
  list: HostRow[];
  value: number | undefined;
  onChange: (id: number) => void;
  all?: boolean;
  note?: (id: number) => ReactNode;
}>) {
  const { t } = useTranslation();
  const lookOf = useHostLook();
  const tabs = list.map((host) => ({
    id: host.id,
    name: host.name,
    title: t(`instances.place.${placeOf(host)}`),
    color: lookOf(host.id).color,
  }));
  if (all) {
    const name = t('nav.allInstances', { n: list.length });
    tabs.unshift({ id: ALL_HOSTS, name, title: name, color: 'var(--color-accent)' });
  }
  return (
    <div role="tablist" aria-label={t('nav.instance')} className="flex flex-wrap gap-2">
      {tabs.map(({ id, name, title, color }) => {
        const chosen = id === value;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={chosen}
            title={title}
            onClick={() => onChange(id)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors ${chosen ? '' : 'border-border bg-bg1 hover:bg-bg2'}`}
            style={
              chosen ? { borderColor: color, background: `color-mix(in srgb, ${color} 18%, transparent)` } : undefined
            }
          >
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
            <span className={`max-w-48 truncate font-semibold ${chosen ? 'text-text' : 'text-muted'}`}>{name}</span>
            {note && <span className="text-muted text-xs">{note(id)}</span>}
          </button>
        );
      })}
    </div>
  );
}

// A page about one machine, with a tab per machine next to its title, whatever the menu says: the page
// starts on the menu's choice, and a click changes this page only, until the menu changes.
// global: the page can also show every machine together (children get ALL_HOSTS: they read /api/all, or ask each machine).
// withMenu: a click changes the menu too, for a page whose links open others on the same machine.
// children should key on hostId, to drop the state of the previous machine.
export function HostPage({
  children,
  global = false,
  withMenu = false,
  ...page
}: Readonly<{
  icon: IconName;
  title: string;
  intro?: string;
  global?: boolean;
  withMenu?: boolean;
  children: (hostId: number) => ReactNode;
}>) {
  const { t } = useTranslation();
  const { hosts, list, hostId: menu, choose } = useHost();
  const [picked, setPicked] = useState<{ menu: number | undefined; id: number } | null>(null);
  const isThere = (id: number) => (id === ALL_HOSTS ? global : list.some((h) => h.id === id));
  const start = menu === ALL_HOSTS && !global ? list[0]?.id : menu;
  const shown = picked && picked.menu === menu && isThere(picked.id) ? picked.id : start;
  const pick = (id: number) => (withMenu ? choose(id) : setPicked({ menu, id }));
  return (
    <Page {...page} actions={list.length > 1 && <MachineTabs list={list} value={shown} onChange={pick} all={global} />}>
      <ErrorText>{hosts.error && errorText(t, hosts.error)}</ErrorText>
      {shown !== undefined && children(shown)}
    </Page>
  );
}
