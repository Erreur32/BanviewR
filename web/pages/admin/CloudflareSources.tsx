import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CloudflareSources } from '../../../shared/cloudflare.ts';
import type { JailRow } from '../../../shared/fail2ban.ts';
import { api } from '../../api.ts';
import { type JailKind, jailKind } from '../../cloudflareJails.ts';
import { MachineTabs, useHost } from '../../components/HostSwitch.tsx';
import { Badge, Button } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';

// One jail to tick: a pill with its running bans, ticked = accent
function JailPill({
  jail,
  banned,
  checked,
  onChange,
}: Readonly<{ jail: string; banned: number | undefined; checked: boolean; onChange: (on: boolean) => void }>) {
  return (
    <label
      className={`flex cursor-pointer select-none items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors ${
        checked ? 'border-accent bg-accent/15 text-text' : 'border-border bg-bg0 text-muted hover:border-accent/60'
      }`}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="font-mono">{jail}</span>
      {banned !== undefined && <span className="text-xs tabular-nums text-muted">{banned}</span>}
    </label>
  );
}

const KIND_ORDER: JailKind[] = ['web', 'repeat', 'other'];

// The jails of one kind on one machine
function JailGroup({
  kind,
  names,
  known,
  ticked,
  onToggle,
}: Readonly<{
  kind: JailKind;
  names: string[];
  known: Map<string, JailRow>;
  ticked: string[];
  onToggle: (jail: string, on: boolean) => void;
}>) {
  const { t } = useTranslation();
  const pills = (
    <div className="flex flex-wrap gap-2">
      {names.map((jail) => (
        <JailPill
          key={jail}
          jail={jail}
          banned={known.get(jail)?.currentlyBanned}
          checked={ticked.includes(jail)}
          onChange={(on) => onToggle(jail, on)}
        />
      ))}
    </div>
  );
  if (kind !== 'other') {
    return (
      <div>
        <p className="mb-2 text-xs text-muted">
          {t(`cloudflare.kinds.${kind}`)} <Badge tone="ok">{t('cloudflare.kinds.advised')}</Badge>
        </p>
        {pills}
      </div>
    );
  }
  // Closed unless one is ticked: Cloudflare never sees these services
  return (
    <details open={names.some((n) => ticked.includes(n))}>
      <summary className="cursor-pointer text-xs text-muted">
        {t('cloudflare.kinds.other', { count: names.length })}
      </summary>
      <p className="my-2 text-xs text-muted">{t('cloudflare.kinds.otherHint')}</p>
      {pills}
    </details>
  );
}

// The jails of every instance, none ticked at first, sorted by what Cloudflare can do with them
export function SourcesField({
  value,
  onChange,
}: Readonly<{ value: CloudflareSources; onChange: (value: CloudflareSources) => void }>) {
  const { t } = useTranslation();
  const { list: hosts, hostId: current } = useHost();
  const [tab, setTab] = useState<number | null>(null);
  const lists = useQueries({
    queries: hosts.map((h) => ({
      queryKey: ['hosts', h.id, 'jails'],
      queryFn: () => api.get<{ jails: JailRow[] }>(`/hosts/${h.id}/jails`),
    })),
  });
  const jailsOf = (hostId: number) => value.find((s) => s.hostId === hostId)?.jails ?? [];
  const setJails = (current: CloudflareSources, hostId: number, jails: string[]) => {
    const others = current.filter((s) => s.hostId !== hostId);
    return jails.length > 0 ? [...others, { hostId, jails }] : others;
  };
  const toggle = (hostId: number, jail: string, on: boolean) => {
    const jails = jailsOf(hostId).filter((j) => j !== jail);
    if (on) jails.push(jail);
    onChange(setJails(value, hostId, jails));
  };
  // Every instance, its jails in groups; a jail chosen before and stopped since stays listed, or it
  // could not be unticked
  const groups = hosts.map((h, i) => {
    const rows = lists[i]?.data?.jails ?? [];
    const known = new Map(rows.map((j) => [j.name, j]));
    const names = [...new Set([...rows.map((j) => j.name), ...jailsOf(h.id)])].sort((a, b) => a.localeCompare(b));
    const byKind = Object.fromEntries(
      KIND_ORDER.map((kind) => [
        kind,
        names.filter((name) => jailKind(known.get(name) ?? { name, config: null }) === kind),
      ]),
    ) as Record<JailKind, string[]>;
    return { host: h, error: lists[i]?.error, known, byKind };
  });
  const advised = () =>
    groups.reduce(
      (acc, g) => setJails(acc, g.host.id, [...new Set([...jailsOf(g.host.id), ...g.byKind.web, ...g.byKind.repeat])]),
      value,
    );

  // One machine at a time: the one clicked, else the one of the menu, else the first already sending
  const shown =
    groups.find((g) => g.host.id === tab) ??
    groups.find((g) => g.host.id === current) ??
    groups.find((g) => jailsOf(g.host.id).length > 0) ??
    groups[0];

  return (
    <fieldset className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="font-medium text-sm">{t('cloudflare.sources')}</legend>
        <Button size="sm" variant="secondary" onClick={() => onChange(advised())}>
          {t('cloudflare.pickAdvised')}
        </Button>
      </div>
      {hosts.length > 1 && (
        <MachineTabs
          list={hosts}
          value={shown?.host.id}
          onChange={setTab}
          note={(id) => t('cloudflare.picked', { count: jailsOf(id).length })}
        />
      )}
      {shown && (
        <div className="max-h-96 space-y-4 overflow-y-auto rounded-lg border border-border bg-bg0 p-4">
          {shown.error && <p className="text-xs text-danger">{errorText(t, shown.error)}</p>}
          {KIND_ORDER.filter((kind) => shown.byKind[kind].length > 0).map((kind) => (
            <JailGroup
              key={`${shown.host.id}-${kind}`}
              kind={kind}
              names={shown.byKind[kind]}
              known={shown.known}
              ticked={jailsOf(shown.host.id)}
              onToggle={(jail, on) => toggle(shown.host.id, jail, on)}
            />
          ))}
        </div>
      )}
      <p className="text-xs text-muted">{t('cloudflare.sourcesHint')}</p>
    </fieldset>
  );
}
