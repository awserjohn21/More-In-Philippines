// Opens the live change feed when the user signs in and closes it when they sign out, so booking
// screens and bells update on their own. If it never opens, every such screen needs a reload to
// show changes. This runs when the user signs in, switches account, or signs out.

import { useEffect } from 'react';
import { API_URL } from '../../../config/api';
import { useTokenState } from '../../States/AuthStates';
import { useRealtimeStore } from '../../States/RealtimeStore';
import { refreshAccessToken } from '../apiClient';
import { getActiveAuthContext } from '../AuthContext';
import { EventStream } from './eventStream';

function routeEvent(type: string, data: unknown): void {
  const store = useRealtimeStore.getState();
  if (type === 'booking.updated') {
    const id = Number((data as { booking_id?: unknown } | null)?.booking_id);
    store.bookingChanged(Number.isFinite(id) ? id : null);
  } else if (type === 'activity.updated') {
    store.activityChanged();
  } else if (type === 'resync') {
    store.resyncAll();
  }
}

/** Mount once, at the app root. */
export function useRealtimeConnection(): void {
  const signedIn = useTokenState((s) => s.accessToken !== null);
  // The feed belongs to one account: a different npub or role needs a new connection, but a
  // refreshed token for the same account must not reconnect every five minutes.
  const npub = useTokenState((s) => s.npub);
  const authContext = useTokenState((s) => s.authContext);

  useEffect(() => {
    if (!signedIn) return;
    const stream = new EventStream({
      url: `${API_URL}/api/events`,
      getToken: () => useTokenState.getState().accessToken,
      getAuthContext: () => useTokenState.getState().authContext || getActiveAuthContext(),
      refreshToken: refreshAccessToken,
      onEvent: routeEvent,
      onOpen: (reconnected) => {
        if (reconnected) useRealtimeStore.getState().resyncAll();
      },
      onStatus: (status) => useRealtimeStore.getState().setStatus(status),
    });
    stream.start();
    return () => {
      stream.stop();
      useRealtimeStore.getState().reset();
    };
  }, [signedIn, npub, authContext]);
}
