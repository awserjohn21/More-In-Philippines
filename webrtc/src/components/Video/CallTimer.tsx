import { memo, useEffect, useReducer } from "react";
import { Chip, Typography } from "@mui/material";

const formatElapsed = (totalSeconds: number) => {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

interface CallTimerProps {
  /** Wall-clock ms when the call started, or null when not in a call. */
  startedAt: number | null;
  variant: "chip" | "plain";
}

/**
 * Owns its own 1 s tick so the elapsed time never re-renders anything above it.
 *
 * This used to be an `elapsedSeconds` counter held in SessionPage and passed down as a prop, which
 * meant every tick re-rendered SessionPage, RoomPanel, ChatSidebar, AdminSidebar, SessionDocuments
 * and the whole VideoConference tree — once per second, for the entire call, competing with the
 * video encoder for the main thread.
 *
 * Both displays still derive from one shared `startedAt`, so they cannot disagree. Deriving from
 * Date.now() rather than counting ticks also means a dropped tick no longer permanently skews the
 * clock.
 */
const CallTimer = memo(({ startedAt, variant }: CallTimerProps) => {
  const [, tick] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (startedAt == null) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt]);

  const label = formatElapsed(
    startedAt == null ? 0 : Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  );

  if (variant === "chip") {
    return <Chip label={label} size="small" color="primary" variant="outlined" />;
  }

  return (
    <Typography
      variant="caption"
      sx={{
        color: "text.secondary", fontWeight: 600,
        fontVariantNumeric: "tabular-nums", minWidth: "3ch",
      }}
    >
      {label}
    </Typography>
  );
});

CallTimer.displayName = "CallTimer";

export default CallTimer;
