// Lets a booking screen or bell know its data changed on the server so it reloads by itself. If it
// does not fire, the screen keeps showing the old status until the user reloads the page. This runs
// when the user has a booking screen or bell open and someone changes one of their bookings or alerts.

import { useEffect, useState } from 'react';
import { useRealtimeStore } from '../../States/RealtimeStore';

/**
 * A counter that starts at 0 when the screen mounts and goes up each time its bookings change.
 * Put it in an effect's dependencies and skip 0, so the initial load is not repeated.
 * With `bookingId`, it only moves for that booking (or after a reconnect).
 */
export function useBookingRevision(bookingId?: number): number {
  const [revision, setRevision] = useState(0);
  useEffect(
    () =>
      useRealtimeStore.subscribe((state, prev) => {
        if (state.bookingRevision === prev.bookingRevision) return;
        const ids = state.changedBookingIds;
        if (bookingId === undefined || ids === 'all' || ids.has(bookingId)) {
          setRevision((r) => r + 1);
        }
      }),
    [bookingId],
  );
  return revision;
}

/** Same as {@link useBookingRevision}, for anything a notification bell shows. */
export function useActivityRevision(): number {
  const [revision, setRevision] = useState(0);
  useEffect(
    () =>
      useRealtimeStore.subscribe((state, prev) => {
        if (state.activityRevision !== prev.activityRevision) setRevision((r) => r + 1);
      }),
    [],
  );
  return revision;
}
