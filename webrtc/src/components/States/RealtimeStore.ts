// Records that the user's bookings or bell changed on the server, so every open screen showing
// them reloads. If it misses a change, a screen keeps the old status until the user reloads. This
// runs when the user is signed in and someone books, reschedules, cancels, confirms or sends an alert.

import { create } from 'zustand';
import type { RealtimeStatus } from '../Utils/realtime/eventStream';

/**
 * One action often touches several rows (a reschedule updates the booking and its request), each
 * announced separately. Waiting this long turns them into one reload per screen.
 */
export const COALESCE_MS = 150;

interface RealtimeState {
  status: RealtimeStatus;
  bookingRevision: number;
  /** Which bookings the latest booking revision covers; `'all'` after a reconnect. */
  changedBookingIds: ReadonlySet<number> | 'all';
  activityRevision: number;
  setStatus: (status: RealtimeStatus) => void;
  /** `null` when the event did not say which booking: treated as all of them. */
  bookingChanged: (id: number | null) => void;
  activityChanged: () => void;
  /** Events may have been missed: every live screen reloads now. */
  resyncAll: () => void;
  reset: () => void;
}

const INITIAL = {
  status: 'idle' as RealtimeStatus,
  bookingRevision: 0,
  changedBookingIds: new Set<number>() as ReadonlySet<number> | 'all',
  activityRevision: 0,
};

export const useRealtimeStore = create<RealtimeState>((set) => {
  let pendingIds: Set<number> | 'all' | null = null;
  let bookingTimer: ReturnType<typeof setTimeout> | null = null;
  let activityTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (bookingTimer) clearTimeout(bookingTimer);
    if (activityTimer) clearTimeout(activityTimer);
    bookingTimer = null;
    activityTimer = null;
    pendingIds = null;
  };

  return {
    ...INITIAL,
    setStatus: (status) => set({ status }),
    bookingChanged: (id) => {
      if (id === null || pendingIds === 'all') {
        pendingIds = 'all';
      } else {
        const ids = pendingIds ?? new Set<number>();
        ids.add(id);
        pendingIds = ids;
      }
      if (bookingTimer) return;
      bookingTimer = setTimeout(() => {
        const ids = pendingIds ?? 'all';
        bookingTimer = null;
        pendingIds = null;
        set((s) => ({ bookingRevision: s.bookingRevision + 1, changedBookingIds: ids }));
      }, COALESCE_MS);
    },
    activityChanged: () => {
      if (activityTimer) return;
      activityTimer = setTimeout(() => {
        activityTimer = null;
        set((s) => ({ activityRevision: s.activityRevision + 1 }));
      }, COALESCE_MS);
    },
    resyncAll: () => {
      clearTimers();
      set((s) => ({
        bookingRevision: s.bookingRevision + 1,
        changedBookingIds: 'all',
        activityRevision: s.activityRevision + 1,
      }));
    },
    reset: () => {
      clearTimers();
      set({ ...INITIAL, changedBookingIds: new Set<number>() });
    },
  };
});
