import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { type Toast, type ToastKind, useNotificationStore } from '../stores/notificationStore.ts';

// One look for every message of the app: colour, icon and title by kind, a bar showing the time left
const LOOK: Record<ToastKind, { tone: string; bar: string; icon: string }> = {
  success: { tone: 'text-ok', bar: 'bg-ok', icon: 'M8 12.5l2.5 2.5L16 9.5' },
  error: { tone: 'text-danger', bar: 'bg-danger', icon: 'M9 9l6 6M15 9l-6 6' },
  info: { tone: 'text-accent', bar: 'bg-accent', icon: 'M12 11v5M12 8h.01' },
  warning: { tone: 'text-warn', bar: 'bg-warn', icon: 'M12 8v4.5M12 16h.01' },
};

function ToastItem({ toast }: { toast: Toast }) {
  const { t } = useTranslation();
  const dismiss = useNotificationStore((s) => s.dismiss);
  const look = LOOK[toast.kind];
  // Paused while the pointer or the keyboard is on it: time to read a long error
  const [paused, setPaused] = useState(false);
  const left = useRef(toast.duration);
  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = setTimeout(() => dismiss(toast.id), left.current);
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [paused, dismiss, toast.id]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hovering only pauses the timer, the close button is the control
    <div
      role={toast.kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="toast-in pointer-events-auto relative overflow-hidden rounded-lg border border-border bg-bg1 shadow-xl shadow-black/40"
    >
      <span className={`absolute inset-y-0 left-0 w-1 ${look.bar}`} />
      <div className="flex items-start gap-3 py-3 pr-3 pl-4">
        <svg
          viewBox="0 0 24 24"
          className={`mt-0.5 h-5 w-5 shrink-0 ${look.tone}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {toast.kind === 'warning' ? <path d="M12 3.5l9.5 16.5h-19z" /> : <circle cx="12" cy="12" r="9.5" />}
          <path d={look.icon} />
        </svg>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-semibold ${look.tone}`}>
            {toast.title ?? t(`toast.${toast.kind}`)}
            {toast.repeat > 1 && <span className="ml-2 font-normal text-muted">×{toast.repeat}</span>}
          </p>
          <p className="mt-0.5 break-words text-sm text-text">{toast.message}</p>
        </div>
        <button
          type="button"
          onClick={() => dismiss(toast.id)}
          className="-mt-1 -mr-1 rounded p-1 text-muted hover:bg-bg2 hover:text-text"
          aria-label={t('common.close')}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <span
        className={`toast-timer absolute bottom-0 left-0 h-0.5 w-full origin-left opacity-70 ${look.bar}`}
        style={{ animationDuration: `${toast.duration}ms`, animationPlayState: paused ? 'paused' : 'running' }}
      />
    </div>
  );
}

const isModal = (d: HTMLDialogElement) => {
  try {
    return d.matches(':modal');
  } catch {
    // A browser without :modal: an open dialog is taken as modal
    return true;
  }
};

// The modal dialog open now, if any. A modal dialog sits in the browser's top layer, above any
// z-index, its backdrop over the rest of the page: messages shown meanwhile go inside it.
function useOpenModal() {
  const [modal, setModal] = useState<HTMLDialogElement | null>(null);
  useEffect(() => {
    const check = () => {
      const open = [...document.querySelectorAll('dialog[open]')].filter((d) => isModal(d as HTMLDialogElement));
      setModal((open.at(-1) as HTMLDialogElement | undefined) ?? null);
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, []);
  return modal;
}

export function Toasts() {
  const toasts = useNotificationStore((s) => s.toasts);
  const modal = useOpenModal();
  const stack = (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((toast) => (
        // A repeat starts the time again
        <ToastItem key={`${toast.id}-${toast.repeat}`} toast={toast} />
      ))}
    </div>
  );
  // Fixed inside the dialog still means the corner of the window
  return modal ? createPortal(stack, modal) : stack;
}
