import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { NavIcon } from './NavIcon.tsx';

// Every field of the app: one height, one frame, one ring when it has the focus
const FRAME =
  'rounded-lg border border-border bg-bg0 text-sm text-text outline-none transition-colors hover:border-muted/60 focus:border-accent focus:ring-2 focus:ring-accent/25 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger';
export const inputClass = `${FRAME} h-10 px-3`;

// In the bar of a TabPanel: as high as its buttons, its label is the placeholder
export function BarInput({
  label,
  value,
  onChange,
  type = 'search',
  className = 'w-56',
}: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'search' | 'text';
  className?: string;
}>) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={label}
      aria-label={label}
      className={`${FRAME} h-8 min-w-24 max-w-full px-3 ${className}`}
    />
  );
}

type Labels = { label: string; hint?: string; error?: string };
type InputProps = Labels & InputHTMLAttributes<HTMLInputElement>;

function Labelled({ id, label, hint, error, children }: Readonly<Labels & { id: string; children: ReactNode }>) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium text-sm">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-danger text-xs">
          {error}
        </p>
      )}
      {hint && !error && <p className="text-pretty text-muted text-xs">{hint}</p>}
    </div>
  );
}

// Only as wide as what they hold
const SHORT: Record<string, string> = { number: 'w-36', time: 'w-36' };

export function TextField({ label, hint, className = '', ...props }: Readonly<InputProps>) {
  const id = useId();
  if (props.type === 'password') {
    return (
      <div className="mb-4">
        <PasswordField label={label} hint={hint} {...props} />
      </div>
    );
  }
  return (
    <div className="mb-4">
      <Labelled id={id} label={label} hint={hint}>
        <input
          id={id}
          {...props}
          className={`${inputClass} block max-w-full ${SHORT[props.type ?? ''] ?? 'w-full'} ${className}`}
        />
      </Labelled>
    </div>
  );
}

// A list with the arrow of the app, not the browser's; className: its width
export function Picker({ children, className = 'w-72', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-block max-w-full align-middle ${className}`}>
      <select {...props} className={`${inputClass} w-full cursor-pointer appearance-none truncate pr-9`}>
        {children}
      </select>
      <NavIcon
        name="chevron"
        size={16}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted"
      />
    </span>
  );
}

export function SelectField({
  label,
  hint,
  children,
  ...props
}: Readonly<Labels & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }>) {
  const id = useId();
  return (
    <div className="mb-4">
      <Labelled id={id} label={label} hint={hint}>
        <Picker id={id} className="w-full" {...props}>
          {children}
        </Picker>
      </Labelled>
    </div>
  );
}

export function TextAreaField({
  label,
  hint,
  className = '',
  ...props
}: Readonly<Labels & TextareaHTMLAttributes<HTMLTextAreaElement>>) {
  const id = useId();
  return (
    <div className="mb-4">
      <Labelled id={id} label={label} hint={hint}>
        <textarea id={id} {...props} className={`${FRAME} block w-full px-3 py-2 font-mono ${className}`} />
      </Labelled>
    </div>
  );
}

// A password, with an eye to read it back before sending it
export function PasswordField({ label, hint, error, ...props }: Readonly<InputProps>) {
  const { t } = useTranslation();
  const id = useId();
  const [shown, setShown] = useState(false);
  const action = t(shown ? 'prefs.passwordHide' : 'prefs.passwordShow');
  return (
    <Labelled id={id} label={label} hint={hint} error={error}>
      <span className="relative block">
        <input
          id={id}
          {...props}
          type={shown ? 'text' : 'password'}
          aria-invalid={error !== undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={`${inputClass} w-full pr-11`}
        />
        <button
          type="button"
          onClick={() => setShown(!shown)}
          disabled={props.disabled}
          aria-label={action}
          title={action}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-text disabled:opacity-50"
        >
          <NavIcon name={shown ? 'eyeOff' : 'eye'} />
        </button>
      </span>
    </Labelled>
  );
}

// A short code: as wide as the code, its characters apart
export function CodeInput({ label, hint, error, ...props }: Readonly<InputProps>) {
  const id = useId();
  return (
    <Labelled id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        {...props}
        className={`${inputClass} block w-56 max-w-full text-center font-mono text-base tracking-[0.25em]`}
      />
    </Labelled>
  );
}

type ToggleProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>;

// On or off, applied as one setting
export function Switch(props: Readonly<ToggleProps>) {
  return (
    <span className="relative inline-flex h-6 w-11 shrink-0">
      <input
        type="checkbox"
        role="switch"
        aria-checked={props.checked ?? false}
        {...props}
        className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        aria-hidden="true"
        className="size-full rounded-full border border-border bg-bg2 transition-colors after:absolute after:top-1 after:left-1 after:size-4 after:rounded-full after:bg-muted after:transition-transform peer-checked:border-accent-strong peer-checked:bg-accent-strong peer-checked:after:translate-x-5 peer-checked:after:bg-on-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:opacity-50"
      />
    </span>
  );
}

// One choice among several that add up (jails, events)
export function ChipToggle({ label, title, ...props }: Readonly<ToggleProps & { label: ReactNode }>) {
  return (
    <label
      title={title}
      className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-border bg-bg0 px-3 py-1 text-muted text-xs transition-colors hover:border-muted/60 has-[:checked]:border-accent has-[:checked]:bg-accent/15 has-[:checked]:font-medium has-[:checked]:text-text has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:disabled]:opacity-60"
    >
      <input type="checkbox" {...props} className="sr-only" />
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${props.checked ? 'bg-accent' : 'border border-muted/60'}`}
      />
      {label}
    </label>
  );
}

// One choice among a few, each with what it means: tiles instead of a drop-down list
export function ChoiceTiles<T extends string>({
  legend,
  options,
  value,
  onChange,
  className,
}: Readonly<{
  legend: string;
  options: { value: T; label: ReactNode; hint: string; icon?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  // The columns of the grid
  className: string;
}>) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 block font-medium text-sm">{legend}</legend>
      <div className={`grid gap-2 ${className}`}>
        {options.map((option) => (
          <label
            key={option.value}
            className={`flex cursor-pointer flex-col gap-1 rounded-xl border-2 p-3 text-sm transition-colors has-[:focus-visible]:outline ${option.icon ? 'items-center text-center' : ''} ${option.value === value ? 'border-accent bg-accent/10' : 'border-border hover:bg-bg2'}`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.icon}
            <span className="font-medium">{option.label}</span>
            <span className="text-pretty text-muted text-xs">{option.hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
