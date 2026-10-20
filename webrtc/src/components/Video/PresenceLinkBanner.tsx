import { useEffect, useRef, useState } from "react";
import { Alert, Button } from "@mui/material";
import { presenceLinkNotice, type PresenceLinkState } from "./presenceLink";

/** How long "Reconnected" stays up before clearing itself. */
export const RECONNECTED_FLASH_MS = 3000;
/** Down this long and the notice stops being a passing blip and says so. */
export const PRESENCE_DOWN_ESCALATE_MS = 30_000;

interface Props {
  state: PresenceLinkState;
  /** False once the user has left or the session ended: nothing is shown then. */
  active?: boolean;
  onRetry: () => void;
}

/**
 * Non-blocking connection notice for the room's presence socket. A polite live region, so a
 * screen reader hears the change without focus moving; no animation, so nothing to gate on
 * prefers-reduced-motion.
 */
export default function PresenceLinkBanner({ state, active = true, onRetry }: Props) {
  const [flash, setFlash] = useState(false);
  const [escalated, setEscalated] = useState(false);
  const wasDown = useRef(false);
  const down = state !== "online";

  useEffect(() => {
    if (!active) {
      wasDown.current = false;
      setFlash(false);
      setEscalated(false);
      return;
    }
    if (down) {
      wasDown.current = true;
      setFlash(false);
      const id = window.setTimeout(() => setEscalated(true), PRESENCE_DOWN_ESCALATE_MS);
      return () => window.clearTimeout(id);
    }
    setEscalated(false);
    if (!wasDown.current) return;
    wasDown.current = false;
    setFlash(true);
    const id = window.setTimeout(() => setFlash(false), RECONNECTED_FLASH_MS);
    return () => window.clearTimeout(id);
  }, [down, active]);

  if (!active) return null;

  if (!down) {
    return flash ? (
      <Alert severity="success" role="status" aria-live="polite" sx={{ mb: 1 }}>
        Reconnected
      </Alert>
    ) : null;
  }

  const notice = presenceLinkNotice(state);
  if (!notice) return null;
  const stuck = escalated && state === "reconnecting";
  const strong = notice.severity === "error" || stuck;
  const message = stuck
    ? "Still trying to reconnect. Check your connection; the consultation will resume once it is back."
    : notice.message;

  return (
    <Alert
      severity={strong ? "error" : notice.severity}
      role={strong ? "alert" : "status"}
      aria-live={strong ? "assertive" : "polite"}
      sx={{ mb: 1 }}
      action={
        notice.showRetry ? (
          <Button color="inherit" size="small" onClick={onRetry}>
            Try again
          </Button>
        ) : undefined
      }
    >
      {message}
    </Alert>
  );
}
