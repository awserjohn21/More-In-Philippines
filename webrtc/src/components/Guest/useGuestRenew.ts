// Keeps a guest's place in the lawyer's room: a ping every minute that the server counts as
// "still here". It fails as being sent out of the room mid-call, or a link that never closes.
// This runs while a guest who came in through a lawyer's link is in the session page.

import { useEffect } from "react";
import api, { extractApiErrorCode } from "../Utils/apiClient";
import { useTokenState } from "../States/AuthStates";
import { GUEST_SESSION_KEY } from "./guestSession";

const PING_EVERY_MS = 60_000;
const CLOSED_CODES = new Set(["GUEST_LINK_CLOSED", "GUEST_LINK_EXPIRED", "GUEST_LINK_USED"]);

export function useGuestRenew(room: string | undefined, onClosed: () => void): void {
  useEffect(() => {
    let guestRoom: string | null = null;
    try { guestRoom = sessionStorage.getItem(GUEST_SESSION_KEY); } catch { /* not a guest */ }
    if (!room || guestRoom !== room) return;

    let stopped = false;
    const ping = async () => {
      try {
        const { data } = await api.post<{ token: string }>("/api/guest/renew");
        if (!stopped) useTokenState.getState().setAccessToken(data.token);
      } catch (err) {
        // A network blip is retried by the next ping; only a closed link ends the visit.
        if (CLOSED_CODES.has(extractApiErrorCode(err) ?? "")) {
          stopped = true;
          window.clearInterval(timer);
          try { sessionStorage.removeItem(GUEST_SESSION_KEY); } catch { /* best effort */ }
          onClosed();
        }
      }
    };
    void ping();
    const timer = window.setInterval(() => void ping(), PING_EVERY_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [room, onClosed]);
}
