import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { errorText } from '../errors.ts';
import { ALL_HOSTS, hostsQuery, placeOf } from '../hosts.ts';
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

// Per-instance pages render for the instance chosen in the sidebar.
// children should key on hostId, to drop the state of the previous instance.
// In the global view, a page with `global` gets ALL_HOSTS (its data comes from /api/all);
// the others are shown once per instance, one under the other, or with `tabs` one at a time.
export function HostSwitch({
  children,
  global = false,
  tabs = false,
}: {
  children: (hostId: number) => ReactNode;
  global?: boolean;
  tabs?: boolean;
}) {
  const { t } = useTranslation();
  const { hosts, list, hostId } = useHost();
  const [tab, setTab] = useState<number | null>(null);
  if (hostId === ALL_HOSTS && !global && tabs) {
    const shown = list.find((h) => h.id === tab) ?? list[0];
    return (
      <div className="space-y-4">
        <div role="tablist" aria-label={t('nav.instance')} className="flex flex-wrap gap-1 border-border border-b">
          {list.map((host) => (
            <button
              key={host.id}
              type="button"
              role="tab"
              aria-selected={host.id === shown?.id}
              onClick={() => setTab(host.id)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${
                host.id === shown?.id
                  ? 'border-accent font-semibold text-text'
                  : 'border-transparent text-muted hover:text-text'
              }`}
            >
              {host.name}
              <span className="ml-2 text-xs text-muted">{t(`instances.place.${placeOf(host)}`)}</span>
            </button>
          ))}
        </div>
        {shown && children(shown.id)}
      </div>
    );
  }
  if (hostId === ALL_HOSTS && !global) {
    return (
      <div className="space-y-8">
        {list.map((host) => (
          <section key={host.id} className="space-y-4">
            <h2 className="border-border border-b pb-1 font-mono text-base font-semibold">{host.name}</h2>
            {children(host.id)}
          </section>
        ))}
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
