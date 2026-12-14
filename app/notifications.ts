import { create } from 'zustand';

export type NotificationKind = 'error' | 'warning' | 'info' | 'success';

export interface AppNotification {
  id: number;
  kind: NotificationKind;
  message: string;
}

interface NotificationsState {
  items: AppNotification[];
  push: (kind: NotificationKind, message: string) => number;
  dismiss: (id: number) => void;
}

/** How long a toast stays visible. Errors stay longer: they usually need reading. */
const TTL_MS: Record<NotificationKind, number> = {
  error: 9000,
  warning: 7000,
  info: 4500,
  success: 3500,
};

/** Cap so a burst of failures (e.g. a flapping watcher) cannot fill the screen. */
const MAX_VISIBLE = 4;

let nextId = 1;

/**
 * Small store, separate from the main `useStore`, for user-visible toasts.
 * Errors that used to end in `console.error` go here instead, so the user
 * learns that something failed and why.
 */
export const useNotifications = create<NotificationsState>((set, get) => ({
  items: [],
  push: (kind, message) => {
    const id = nextId++;
    // Same message already visible: don't stack duplicates.
    if (get().items.some((n) => n.message === message && n.kind === kind)) return id;
    set((s) => ({ items: [...s.items, { id, kind, message }].slice(-MAX_VISIBLE) }));
    setTimeout(() => get().dismiss(id), TTL_MS[kind]);
    return id;
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((n) => n.id !== id) })),
}));

/** Show a toast from anywhere (store actions, bridge, components). */
export function notify(kind: NotificationKind, message: string): void {
  useNotifications.getState().push(kind, message);
}

/** Best-effort readable text for an unknown thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
