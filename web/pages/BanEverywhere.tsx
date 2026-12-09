import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BanEverywhereResult, JailRow, UnreachableHost } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { Badge, Button, ErrorText, Modal } from '../components/ui.tsx';
import { conflictText, errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

// The usual answer to a returning address first, then ssh, then the first running jail
const PREFERRED = ['recidive', 'sshd'];
const pickJail = (names: string[]) => PREFERRED.find((p) => names.includes(p)) ?? names[0] ?? '';

// One address banned on every instance at once, each in the jail chosen for it. Each instance
// answers on its own: the result says where it worked and why not elsewhere.
function BanEverywhereForm({ ip, onDone }: Readonly<{ ip: string; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const jails = useQuery({
    queryKey: ['all', 'jails'],
    queryFn: () => api.get<{ jails: JailRow[]; unreachable: UnreachableHost[] }>('/all/jails'),
  });
  // The running jails of each instance, named without the instance prefix of the global view
  const byHost = hosts.map((host) => {
    const names = (jails.data?.jails ?? [])
      .filter((j) => j.hostId === host.id && j.running)
      .map((j) => j.name.slice(host.name.length + 1));
    return { host, names };
  });
  // Unticked instances and jails changed by hand; the rest follows the defaults
  const [off, setOff] = useState<Set<number>>(new Set());
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [results, setResults] = useState<BanEverywhereResult['results'] | null>(null);
  const on = byHost
    .filter(({ host, names }) => names.length > 0 && !off.has(host.id))
    .map(({ host, names }) => ({ hostId: host.id, jail: chosen[host.id] ?? pickJail(names) }));

  const ban = useMutation({
    mutationFn: () => api.post<BanEverywhereResult>('/all/ban', { target: ip, on }),
    onSuccess: (res) => {
      setResults(res.results);
      queryClient.invalidateQueries({ queryKey: ['hosts'] });
      queryClient.invalidateQueries({ queryKey: ['all'] });
      const done = res.results.filter((r) => r.ok).length;
      notify(
        done === res.results.length ? 'success' : 'warning',
        t('banEverywhere.done', { done, total: res.results.length }),
      );
    },
  });
  const nameOf = (hostId: number) => hosts.find((h) => h.id === hostId)?.name ?? `#${hostId}`;

  if (results) {
    return (
      <div className="space-y-3 text-sm">
        <ul className="divide-y divide-border rounded-md border border-border">
          {results.map((r) => (
            <li key={r.hostId} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Badge tone={r.ok ? 'ok' : 'danger'}>{r.ok ? t('banEverywhere.ok') : t('banEverywhere.failed')}</Badge>
              <span className="font-medium">{nameOf(r.hostId)}</span>
              <span className="font-mono text-xs text-muted">{r.jail}</span>
              {r.error && <span className="text-xs text-danger">{r.error}</span>}
            </li>
          ))}
        </ul>
        <Button onClick={onDone}>{t('common.close')}</Button>
      </div>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    ban.mutate();
  }
  return (
    <form onSubmit={submit} className="space-y-3 text-sm">
      <p className="text-muted">{t('banEverywhere.intro', { ip })}</p>
      <ErrorText>
        {(jails.error && errorText(t, jails.error)) || (ban.error && conflictText(t, ban.error, 'jails.ownAddress'))}
      </ErrorText>
      {jails.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {jails.data && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {byHost.map(({ host, names }) => {
            const reachable = names.length > 0;
            return (
              <li key={host.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <label className="flex min-w-40 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={reachable && !off.has(host.id)}
                    disabled={!reachable}
                    onChange={(e) => {
                      const next = new Set(off);
                      if (e.target.checked) next.delete(host.id);
                      else next.add(host.id);
                      setOff(next);
                    }}
                  />
                  <span className="font-medium">{host.name}</span>
                </label>
                {reachable ? (
                  <select
                    aria-label={t('banEverywhere.jailOf', { name: host.name })}
                    value={chosen[host.id] ?? pickJail(names)}
                    disabled={off.has(host.id)}
                    onChange={(e) => setChosen({ ...chosen, [host.id]: e.target.value })}
                    className="rounded-md border border-border bg-bg0 px-2 py-1 font-mono text-xs"
                  >
                    {names.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs text-muted">{t('banEverywhere.noJail')}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={on.length === 0 || ban.isPending}>
          {t('banEverywhere.submit', { count: on.length })}
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

// The button, shown when there is more than one instance
export function BanEverywhere({ ip }: Readonly<{ ip: string }>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const count = useQuery(hostsQuery).data?.hosts.length ?? 0;
  if (count < 2) return null;
  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        {t('banEverywhere.button')}
      </Button>
      <Modal open={open} title={t('banEverywhere.title', { ip })} onClose={() => setOpen(false)}>
        {/* key: a new window starts from the defaults again */}
        {open && <BanEverywhereForm key={ip} ip={ip} onDone={() => setOpen(false)} />}
      </Modal>
    </>
  );
}
