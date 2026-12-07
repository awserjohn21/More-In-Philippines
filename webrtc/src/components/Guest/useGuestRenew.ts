// Keeps a guest's place in the lawyer's room: signs them back in after a reload, then pings every
// minute so the server counts them as "still here". It fails as being sent out of the room mid-call
// or after a refresh, or a link that never closes.
// This runs while a guest who came in through a lawyer's link is in the session page.

import { useEffect, useState } from "react";
import api, { extractApiErrorCode } from "../Utils/apiClient";
import { useTokenState } from "../States/AuthStates";
import { GUEST_SESSION_KEY, endGuestVisit, resumeGuest } from "./guestSession";

const PING_EVERY_MS = 60_000;
const CLOSED_CODES = new Set(["GUEST_LINK_CLOSED", "GUEST_LINK_EXPIRED"]);

const guestRoomOf = (): string | null => {
  try { return sessionStorage.getItem(GUEST_SESSION_KEY); } catch { return null; }
};

/** True once the page may use the session: at once for anyone but a guest, after the reload resume for one. */
export function useGuestRenew(room: string | undefined, onClosed: () => void): boolean {
  const isGuest = !!room && guestRoomOf() === room;
  const [ready, setReady] = useState(!isGuest || !!useTokenState.getState().accessToken);

  useEffect(() => {
    if (!room || guestRoomOf() !== room) {
      setReady(true);
      return;
    }

    let stopped = false;
    let timer: number | undefined;
    const end = () => {
      stopped = true;
      window.clearInterval(timer);
      void endGuestVisit().finally(onClosed);
    };
    const ping = async () => {
      try {
        const { data } = await api.post<{ token: string }>("/api/guest/renew");
        if (!stopped) useTokenState.getState().setAccessToken(data.token);
      } catch (err) {
        // A network blip is retried by the next ping; only a closed link ends the visit.
        if (CLOSED_CODES.has(extractApiErrorCode(err) ?? "")) end();
      }
    };

    void (async () => {
      if (!useTokenState.getState().accessToken && !(await resumeGuest())) {
        if (!stopped) end();
        return;
      }
      if (stopped) return;
      setReady(true);
      await ping();
      if (stopped) return;
      timer = window.setInterval(() => void ping(), PING_EVERY_MS);
    })();

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [room, onClosed]);

  return ready;
}
