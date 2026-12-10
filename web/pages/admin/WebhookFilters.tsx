import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { JailRow } from '../../../shared/fail2ban.ts';
import type { WebhookRow } from '../../../shared/notifications.ts';
import { api } from '../../api.ts';
import { useCurrentUser } from '../../auth.ts';
import { Button, CheckboxField, TextField } from '../../components/ui.tsx';
import { browserTimeZone } from '../../dates.ts';
import { plainJail } from '../../hosts.ts';
import { notify } from '../../stores/notificationStore.ts';

// Which jails and which hours a channel is told about
export type Filters = Pick<WebhookRow, 'jails' | 'activeFrom' | 'activeTo'>;
export const NO_FILTERS: Filters = { jails: [], activeFrom: null, activeTo: null };

// 450 -> "07:30" and back, for <input type="time">
export const toHhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const fromHhmm = (value: string) => {
  const [h, m] = value.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

// The admin's own time zone, as the hours are typed in it
export function useTimeZone() {
  const { timezone } = useCurrentUser();
  return timezone === 'browser' ? browserTimeZone() : timezone;
}

const byName = (a: string, b: string) => a.localeCompare(b);

// Jail names across every instance, without the instance prefix
function useJailNames() {
  const all = useQuery({
    queryKey: ['all', 'jails'],
    queryFn: () => api.get<{ jails: JailRow[] }>('/all/jails'),
    staleTime: 60_000,
  });
  return [...new Set((all.data?.jails ?? []).map((j) => plainJail(j.name)))].sort(byName);
}

export function FiltersFields({ value, onChange }: Readonly<{ value: Filters; onChange: (next: Filters) => void }>) {
  const { t } = useTranslation();
  const known = useJailNames();
  // A jail kept in the filter stays listed even when no instance has it right now
  const names = [...new Set([...known, ...value.jails])].sort(byName);
  const timed = value.activeFrom !== null;
  const toggleJail = (name: string, on: boolean) =>
    onChange({ ...value, jails: on ? [...value.jails, name] : value.jails.filter((j) => j !== name) });
  // No jail picked means every jail, those added later included: the list only when choosing
  const [choosing, setChoosing] = useState(value.jails.length > 0);

  return (
    <div className="mb-4 space-y-3">
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t('notifications.filters.jails')}</legend>
        <CheckboxField
          label={t('notifications.filters.everyJail')}
          checked={!choosing}
          onChange={(e) => {
            setChoosing(!e.target.checked);
            if (e.target.checked) onChange({ ...value, jails: [] });
          }}
        />
        {choosing && (
          <>
            <p className="my-2 flex flex-wrap items-center gap-2 text-xs text-muted">
              {t('notifications.filters.jailsHint')}
              <Button type="button" variant="secondary" size="sm" onClick={() => onChange({ ...value, jails: names })}>
                {t('notifications.filters.checkAll')}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => onChange({ ...value, jails: [] })}>
                {t('notifications.filters.checkNone')}
              </Button>
            </p>
            <div className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto sm:grid-cols-3">
              {names.map((name) => (
                <CheckboxField
                  key={name}
                  label={name}
                  checked={value.jails.includes(name)}
                  onChange={(e) => toggleJail(name, e.target.checked)}
                />
              ))}
            </div>
          </>
        )}
      </fieldset>
      <fieldset>
        <CheckboxField
          label={t('notifications.filters.hours')}
          checked={timed}
          onChange={(e) =>
            onChange({
              ...value,
              activeFrom: e.target.checked ? 8 * 60 : null,
              activeTo: e.target.checked ? 22 * 60 : null,
            })
          }
        />
        {timed && (
          <div className="mt-2 grid grid-cols-2 gap-x-4">
            <TextField
              label={t('notifications.filters.from')}
              type="time"
              value={toHhmm(value.activeFrom ?? 0)}
              onChange={(e) => onChange({ ...value, activeFrom: fromHhmm(e.target.value) })}
              required
            />
            <TextField
              label={t('notifications.filters.to')}
              type="time"
              value={toHhmm(value.activeTo ?? 0)}
              onChange={(e) => onChange({ ...value, activeTo: fromHhmm(e.target.value) })}
              required
            />
          </div>
        )}
        <p className="text-xs text-muted">{t('notifications.filters.hoursHint')}</p>
      </fieldset>
    </div>
  );
}

// "sshd, recidive · 08:00 to 22:00 · signed", for the table
export function filtersSummary(t: TFunction, w: WebhookRow) {
  const parts = [w.jails.length ? w.jails.join(', ') : t('notifications.filters.allJails')];
  parts.push(
    w.activeFrom === null || w.activeTo === null
      ? t('notifications.filters.always')
      : t('notifications.filters.between', { from: toHhmm(w.activeFrom), to: toHhmm(w.activeTo), tz: w.timezone }),
  );
  if (w.signed) parts.push(t('notifications.signing.signed'));
  return parts.join(' · ');
}

// Shown once: the server keeps it to sign, but never sends it back
export function SecretView({ secret, onDone }: Readonly<{ secret: string; onDone: () => void }>) {
  const { t } = useTranslation();
  const canCopy = window.isSecureContext && 'clipboard' in navigator;
  async function copy() {
    await navigator.clipboard.writeText(secret);
    notify('success', t('notifications.signing.copied'));
  }
  return (
    <div className="space-y-3 text-sm">
      <p className="rounded-md border border-warn/50 bg-warn/10 p-3">{t('notifications.signing.once')}</p>
      <input
        readOnly
        value={secret}
        aria-label={t('notifications.signing.secret')}
        onFocus={(e) => e.target.select()}
        className="w-full rounded-md border border-border bg-bg0 px-3 py-2 font-mono text-xs"
      />
      <p className="text-muted">{t('notifications.signing.howTo')}</p>
      <div className="flex gap-2">
        {canCopy && (
          <Button variant="secondary" onClick={copy}>
            {t('notifications.signing.copy')}
          </Button>
        )}
        <Button onClick={onDone}>{t('notifications.signing.done')}</Button>
      </div>
    </div>
  );
}
