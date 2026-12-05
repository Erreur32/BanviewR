import { useTranslation } from 'react-i18next';

const UNITS = [
  { id: 'm', seconds: 60 },
  { id: 'h', seconds: 3600 },
  { id: 'd', seconds: 86400 },
] as const;
type Unit = (typeof UNITS)[number]['id'];

// The largest unit that divides it: 3600 -> 1 h, 5400 -> 90 min
function split(seconds: number): { amount: string; unit: Unit } {
  for (const u of [...UNITS].reverse()) {
    if (seconds >= u.seconds && seconds % u.seconds === 0) return { amount: String(seconds / u.seconds), unit: u.id };
  }
  return { amount: String(Math.max(1, Math.round(seconds / 60))), unit: 'm' };
}

// A number and a unit; bantime also offers "permanent" (-1)
export function DurationField({
  label,
  value,
  onChange,
  permanent,
  disabled,
}: Readonly<{
  label: string;
  value: number;
  onChange: (seconds: number) => void;
  permanent?: boolean;
  disabled: boolean;
}>) {
  const { t } = useTranslation();
  const forever = value < 0;
  const { amount, unit } = split(forever ? 3600 : value);
  const seconds = (a: string, u: Unit) => Math.max(1, Number(a) || 0) * (UNITS.find((x) => x.id === u)?.seconds ?? 60);
  return (
    <div className="mb-4">
      <span className="mb-1 block text-sm text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={1}
          className="w-24 rounded-md border border-border bg-bg0 px-2 py-1.5 text-sm"
          aria-label={label}
          value={forever ? '' : amount}
          disabled={disabled || forever}
          onChange={(e) => onChange(seconds(e.target.value, unit))}
        />
        <select
          className="rounded-md border border-border bg-bg0 px-2 py-1.5 text-sm"
          aria-label={t('jail.unit')}
          value={unit}
          disabled={disabled || forever}
          onChange={(e) => onChange(seconds(amount, e.target.value as Unit))}
        >
          {UNITS.map((u) => (
            <option key={u.id} value={u.id}>
              {t(`jail.units.${u.id}`)}
            </option>
          ))}
        </select>
        {permanent && (
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={forever}
              disabled={disabled}
              onChange={(e) => onChange(e.target.checked ? -1 : 3600)}
            />
            {t('jails.permanent')}
          </label>
        )}
      </div>
    </div>
  );
}
