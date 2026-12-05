import { create } from 'zustand';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';
export type Toast = { id: number; kind: ToastKind; message: string; title?: string; duration: number; repeat: number };
export type ToastOptions = { title?: string; duration?: number };

// Long enough to read: an error stays the longest, a success goes quickly
const DURATION_MS: Record<ToastKind, number> = { success: 4000, info: 6000, warning: 8000, error: 10_000 };
const MAX_SHOWN = 5;
let nextId = 1;

type NotificationState = {
  toasts: Toast[];
  notify: (kind: ToastKind, message: string, options?: ToastOptions) => void;
  dismiss: (id: number) => void;
};

export const useNotificationStore = create<NotificationState>((set, get) => ({
  toasts: [],
  notify: (kind, message, options = {}) => {
    const toasts = get().toasts;
    // The same message again (a button clicked twice) counts up instead of stacking
    const same = toasts.find((t) => t.kind === kind && t.message === message);
    if (same) {
      set({ toasts: toasts.map((t) => (t === same ? { ...t, repeat: t.repeat + 1 } : t)) });
      return;
    }
    const toast = {
      id: nextId++,
      kind,
      message,
      title: options.title,
      duration: options.duration ?? DURATION_MS[kind],
      repeat: 1,
    };
    set({ toasts: [...toasts, toast].slice(-MAX_SHOWN) });
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

// Usable outside React (query error handlers)
export const notify = (kind: ToastKind, message: string, options?: ToastOptions) =>
  useNotificationStore.getState().notify(kind, message, options);
