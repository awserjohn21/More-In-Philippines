// Keeps the lawyer shown as online and reports who is waiting in their video room. The server
// treats a ping in the last 150 seconds as online, so a failed or stopped heartbeat makes the
// "Join conference" button vanish from the lawyer's card and a waiting client go unannounced.
// This runs while a lawyer has the app open on any page, pinging every minute, hidden tab or not.

import { useEffect, useState } from "react";

import api, { extractApiError } from "../Utils/apiClient";

const PING_EVERY_MS = 60_000;

export function useLawyerPresenceHeartbeat(enabled: boolean): { waiting: string[] } {
  const [waiting, setWaiting] = useState<string[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const ping = async () => {
      try {
        const res = await api.post("/api/presence/heartbeat");
        const names = (res?.data?.waiting ?? []).map((w: { display_name: string }) => w.display_name);
        if (!cancelled) setWaiting(names);
      } catch (err) {
        // Best effort: the next ping retries.
        console.debug("[presence] heartbeat failed:", extractApiError(err));
      }
    };

    // Keeps pinging in a hidden tab (browsers still allow a once-a-minute timer there): a lawyer
    // with the app in a background tab is still at their desk, and stopping took the clients'
    // "Join conference" button away. Coming back to the tab pings at once.
    void ping();
    const timer = window.setInterval(() => void ping(), PING_EVERY_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void ping();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);

  return { waiting };
}
