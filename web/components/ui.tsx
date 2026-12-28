import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDismissed } from '../persisted.ts';
import { boldParts, sentences } from '../sentences.ts';
import { type IconName, NavIcon } from './NavIcon.tsx';

export function Card({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-md border border-border bg-bg1 p-5">
      {title && <h2 className="mb-4 text-base font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

const BUTTON_VARIANTS = {
  primary: 'border-accent-strong bg-accent-strong text-on-accent hover:brightness-110',
  secondary: 'border-border bg-bg2 text-text hover:bg-border',
  danger: 'border-danger/40 bg-danger/10 text-danger hover:bg-danger/20',
  // A switch in its on position: green frame
  on: 'border-ok bg-ok/10 text-ok hover:bg-ok/20',
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BUTTON_VARIANTS;
  // icon: a square for one icon, labelled by its aria-label and title; grows to fit a text
  size?: 'md' | 'sm' | 'icon';
};
const BUTTON_SIZES = {
  md: 'px-4 py-2 text-sm',
  sm: 'px-2.5 py-1 text-xs',
  icon: 'inline-flex h-8 min-w-8 items-center justify-center px-1.5 text-xs',
};

export function Button({ className = '', variant = 'primary', size = 'md', ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={`rounded-md border font-medium disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON_SIZES[size]} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}

// Destructive action in two clicks: the first one arms the button for a few seconds
export function ConfirmButton({
  confirmLabel,
  onConfirm,
  children,
  ...props
}: Omit<ButtonProps, 'onClick'> & { confirmLabel: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      variant="danger"
      {...props}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? confirmLabel : children}
    </Button>
  );
}

const BADGE_TONES = {
  neutral: 'border-border text-muted',
  ok: 'border-ok/50 text-ok',
  danger: 'border-danger/50 text-danger',
  warn: 'border-warn/50 text-warn',
  accent: 'border-accent/50 text-accent',
};

export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof BADGE_TONES; children: ReactNode }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

// Sub pages of one page, or the instances of a page, as tabs over a bottom line
export function Tabs<T extends string | number>({
  label,
  tabs,
  value,
  onChange,
}: Readonly<{
  label: string;
  tabs: { id: T; label: string; extra?: ReactNode }[];
  value: T | undefined;
  onChange: (value: T) => void;
}>) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 border-border border-b">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === value}
          onClick={() => onChange(tab.id)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${
            tab.id === value ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'
          }`}
        >
          {/* The bold copy, hidden, keeps the width: the tabs do not move when the chosen one turns bold */}
          <span className="inline-grid">
            <span aria-hidden className="invisible col-start-1 row-start-1 font-semibold">
              {tab.label}
            </span>
            <span className={`col-start-1 row-start-1 ${tab.id === value ? 'font-semibold' : ''}`}>{tab.label}</span>
          </span>
          {tab.extra}
        </button>
      ))}
    </div>
  );
}

// A few exclusive choices side by side: display mode, chart format
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="inline-flex gap-0.5 rounded-lg border border-border bg-bg1 p-0.5">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`rounded-md px-3 py-1.5 text-xs ${option.value === value ? 'bg-accent/15 font-semibold text-accent' : 'text-muted hover:text-text'}`}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

const STATUS_ICONS = {
  danger: 'M9 9l6 6M15 9l-6 6',
  warn: 'M12 8v4.5M12 16h.01',
  accent: 'M12 11v5M12 8h.01',
  ok: 'M8 12.5l2.5 2.5L16 9.5',
};
export type StatusTone = keyof typeof STATUS_ICONS;

// How serious a message is, the same drawing in the page and in the toasts: a triangle for a warning
export function StatusIcon({ tone, className }: Readonly<{ tone: StatusTone; className: string }>) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {tone === 'warn' ? <path d="M12 3.5l9.5 16.5h-19z" /> : <circle cx="12" cy="12" r="9.5" />}
      <path d={STATUS_ICONS[tone]} />
    </svg>
  );
}

const NOTICE_TONES: Record<StatusTone, { frame: string; icon: string }> = {
  danger: { frame: 'border-danger/40 border-l-danger bg-danger/10', icon: 'text-danger' },
  warn: { frame: 'border-warn/40 border-l-warn bg-warn/10', icon: 'text-warn' },
  accent: { frame: 'border-accent/40 border-l-accent bg-accent/10', icon: 'text-accent' },
  ok: { frame: 'border-ok/40 border-l-ok bg-ok/10', icon: 'text-ok' },
};

// Every message in a page, one frame for all, its colour and icon say how serious it is:
// danger: something does not work; warn: to look at; accent: good to know; ok: done
export function Notice({
  tone = 'warn',
  dismiss,
  children,
}: Readonly<{ tone?: StatusTone; dismiss?: string; children: ReactNode }>) {
  const { t } = useTranslation();
  // A note that is not essential (privacy, hint) gets a cross and stays closed in this browser
  const [closed, close] = useDismissed(dismiss);
  if (closed) return null;
  const look = NOTICE_TONES[tone];
  return (
    <div
      className={`flex items-start gap-3 rounded-lg border border-l-4 px-4 py-3 text-left text-sm text-text ${look.frame}`}
    >
      <StatusIcon tone={tone} className={`size-5 ${look.icon}`} />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {dismiss !== undefined && (
        <button
          type="button"
          onClick={close}
          aria-label={t('common.close')}
          title={t('common.close')}
          className="-mr-1 shrink-0 rounded px-1 leading-none opacity-70 hover:opacity-100"
        >
          ×
        </button>
      )}
    </div>
  );
}

// What a page or a card is for: one sentence per line, the words marked <b> in bold; a sentence too
// long for the window is cut in even lines, never with a word left alone.
// lead: the text at the top of a page, along a line in the accent colour
export function Intro({
  children,
  className = '',
  lead = false,
}: Readonly<{ children: string; className?: string; lead?: boolean }>) {
  return (
    <p
      className={`text-sm text-muted ${lead ? 'space-y-1 border-accent/60 border-l-2 py-0.5 pl-4 leading-relaxed' : 'space-y-0.5'} ${className}`}
    >
      {sentences(children).map((sentence) => (
        <span key={sentence} className="block text-balance">
          {boldParts(sentence).map(({ part, bold }) =>
            bold ? (
              <strong key={part} className="font-semibold text-text">
                {part}
              </strong>
            ) : (
              part
            ),
          )}
        </span>
      ))}
    </p>
  );
}

// The title of a page, with its icon of the menu
export function PageTitle({ icon, children }: Readonly<{ icon: IconName; children: ReactNode }>) {
  return (
    <h1 className="flex items-center gap-3 font-semibold text-2xl tracking-tight">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
        <NavIcon name={icon} size={22} />
      </span>
      {children}
    </h1>
  );
}

// Horizontal scroll on small screens, header cells from `columns`
export function Table({ columns, children }: { columns: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-bg1 text-xs text-muted">
          <tr>
            {columns.map((col, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static header list
              <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        {/* Cells on one line, the table scrolls sideways when the window is too narrow; the last column
            (actions) only takes the room it needs */}
        <tbody className="divide-y divide-border [&_td:last-child]:w-px [&_td]:whitespace-nowrap [&_td]:px-3 [&_td]:py-2 [&_td]:align-middle">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function CheckboxField({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" {...props} />
      {label}
    </label>
  );
}

const fieldClass =
  'w-full rounded-md border border-border bg-bg0 px-3 py-2 text-sm text-text outline-none focus:border-accent';

type FieldProps = { label: string; hint?: string };

export function TextField({ label, hint, ...props }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
      </label>
      <input id={id} className={fieldClass} {...props} />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function SelectField({
  label,
  hint,
  children,
  ...props
}: FieldProps & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  const id = useId();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
      </label>
      <select id={id} className={fieldClass} {...props}>
        {children}
      </select>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function TextAreaField({ label, hint, ...props }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
      </label>
      <textarea id={id} className={`${fieldClass} font-mono`} {...props} />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

const MODAL_WIDTHS = { md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-5xl' } as const;

// A native modal dialog: focus kept inside, Escape and the close button call onClose. The content
// mounts only while open, so a form inside starts empty each time.
export function Modal({
  open,
  title,
  onClose,
  size = 'md',
  children,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  size?: 'md' | 'lg' | 'xl';
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (open && !el?.open) {
      el?.showModal();
      // The first field, not the close button the browser would pick
      el?.querySelector<HTMLElement>('input:not([type=hidden]):not([readonly]), select, textarea')?.focus();
    }
    if (!open && el?.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      className={`m-auto max-h-[90vh] w-full ${MODAL_WIDTHS[size]} rounded-lg border border-border bg-bg1 p-6 text-text backdrop:bg-black/60`}
    >
      {open && (
        <>
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="text-base font-semibold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="rounded px-2 text-lg leading-none text-muted hover:bg-bg2 hover:text-text"
            >
              ×
            </button>
          </div>
          {children}
        </>
      )}
    </dialog>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <div role="alert" className="mb-4">
      <Notice tone="danger">{children}</Notice>
    </div>
  );
}

const LOGO_CELLS = [4, 24, 44];

// One banned cell among the others, same drawing as public/favicon.svg
export function Logo({
  size,
  className = '',
  iconOnly = false,
}: {
  size: number;
  className?: string;
  iconOnly?: boolean;
}) {
  return (
    <span
      role="img"
      aria-label="BanviewR"
      className={`inline-flex items-center gap-2 font-mono font-semibold ${className}`}
    >
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        {LOGO_CELLS.flatMap((y) =>
          LOGO_CELLS.map((x) => (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width="16"
              height="16"
              rx="3"
              className={x === 44 && y === 4 ? 'fill-danger' : 'fill-muted'}
            />
          )),
        )}
      </svg>
      {!iconOnly && (
        <span>
          <span className="text-muted">[</span>ban<span className="text-danger">view</span>r
          <span className="text-muted">]</span>
        </span>
      )}
    </span>
  );
}

// Centered single-card page for setup and sign-in
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="mb-6 text-center">
          <Logo size={30} className="text-2xl" />
        </p>
        <Card title={title}>{children}</Card>
      </div>
    </main>
  );
}

// Something is on its way: a turning ring, so a slow answer does not look like a broken page
export function Spinner({ className = 'size-4' }: Readonly<{ className?: string }>) {
  return (
    <svg
      className={`${className} shrink-0 animate-spin text-accent`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Loading({ label }: Readonly<{ label?: string }>) {
  const { t } = useTranslation();
  return (
    <p role="status" className="mb-4 flex items-center gap-2 text-sm text-muted">
      <Spinner />
      {label ?? t('common.loading')}
    </p>
  );
}
