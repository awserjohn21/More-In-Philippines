// Keeps the lawyer shown as online and reports who is waiting in their video room. The server
// treats a ping in the last 150 seconds as online, so a failed or stopped heartbeat makes the
// "Join conference" button vanish from the lawyer's card and a waiting client go unannounced.
// This runs while a lawyer has the app open and visible, pinging every minute.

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

    let timer: number | null = null;
    const start = () => {
      if (timer !== null) return;
      void ping();
      timer = window.setInterval(() => void ping(), PING_EVERY_MS);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);

  return { waiting };
}
