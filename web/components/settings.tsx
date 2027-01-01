import { type ReactNode, useId } from 'react';
import { Switch } from './fields.tsx';
import { frameClass } from './ui.tsx';

// Settings as lines: what it is on the left, its control on the right, only as wide as what it holds

export function SettingsCard({ title, children }: Readonly<{ title?: string; children: ReactNode }>) {
  const card = <div className={`${frameClass} divide-y divide-border`}>{children}</div>;
  if (!title) return card;
  return (
    <section className="space-y-2">
      <h3 className="font-semibold text-sm">{title}</h3>
      {card}
    </section>
  );
}

// stacked: a control too wide for the right side goes below. htmlFor: the id of a single field
export function SettingRow({
  label,
  hint,
  htmlFor,
  stacked = false,
  children,
}: Readonly<{ label: ReactNode; hint?: ReactNode; htmlFor?: string; stacked?: boolean; children: ReactNode }>) {
  const title = 'flex flex-wrap items-center gap-2 font-medium text-sm';
  return (
    <div className={`gap-x-8 gap-y-3 px-5 py-4 ${stacked ? 'space-y-3' : 'flex flex-wrap items-center'}`}>
      <div className="min-w-48 flex-1">
        {htmlFor ? (
          <label htmlFor={htmlFor} className={title}>
            {label}
          </label>
        ) : (
          <p className={title}>{label}</p>
        )}
        {hint && <div className="mt-1 text-pretty text-muted text-xs">{hint}</div>}
      </div>
      <div className={stacked ? '' : 'max-w-full shrink-0'}>{children}</div>
    </div>
  );
}

export function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: Readonly<{
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}>) {
  const id = useId();
  return (
    <SettingRow label={label} hint={hint} htmlFor={id}>
      <Switch id={id} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </SettingRow>
  );
}

// Fields that go together, under the lines of the same card
export function SettingFields({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="px-5 pt-4">{children}</div>;
}

// A setting in plain words, with the name fail2ban gives it in its files
export function SettingName({ label, name }: Readonly<{ label: string; name: string }>) {
  return (
    <>
      {label} <code className="font-mono font-normal text-muted text-xs">{name}</code>
    </>
  );
}
