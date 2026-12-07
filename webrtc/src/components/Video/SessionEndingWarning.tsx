// The countdown banner in the video room: first how long until the booked time ends, then how long
// until the room closes for everyone. It goes wrong as a banner that never appears, counts the wrong
// time, or stays after the call ended. This runs in the last stretch of every consultation. On a phone it
// shrinks to a "5 min left" pill over the video.

import { memo, useEffect, useReducer } from "react";
import { Box, Typography, alpha, useTheme } from "@mui/material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import { SESSION_BOOKED_MINUTES, SESSION_LEEWAY_MINUTES } from "../Client/Calendar/bookingAvailability";
import { PHONE_CHIP_SX } from "./phoneLayout";

const CAP_MINUTES = SESSION_BOOKED_MINUTES + SESSION_LEEWAY_MINUTES;

interface SessionEndingWarningProps {
  /** Wall-clock ms when the room will be force-ended, or null before the server's
   *  warning has arrived. */
  endsAt: number | null;
  /** Wall-clock ms when the booked time ends. Null from a server that predates it: the banner
   *  then keeps its single "This session ends" message, counting to `endsAt`. */
  bookedEndsAt?: number | null;
  variant?: "banner" | "chip";
}

const formatRemaining = (totalSeconds: number) => {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

/**
 * Owns its own 1s tick, same reasoning as CallTimer: this banner can be on screen for the
 * whole warning lead and leeway (30 minutes by default), so counting down via the
 * parent's state would re-render the whole VideoConference tree once a second for that
 * entire stretch, instead of just this one banner.
 *
 * Derived from a fixed `endsAt` deadline rather than a decrementing counter, so a dropped
 * tick (backgrounded tab, slow render) never permanently skews the displayed time — the
 * next tick just recomputes from Date.now() and catches back up.
 */
const SessionEndingWarning = memo(({ endsAt, bookedEndsAt = null, variant = "banner" }: SessionEndingWarningProps) => {
  const theme = useTheme();
  const [, tick] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (endsAt == null) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsAt]);

  if (endsAt == null) return null;
  const remaining = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
  // The server's own "session-ended" message takes over the instant its clock actually
  // fires -- this just needs to stop counting below zero while that message is in flight.
  if (remaining <= 0) return null;
  const bookedRemaining =
    bookedEndsAt == null ? null : Math.max(0, Math.round((bookedEndsAt - Date.now()) / 1000));

  if (variant === "chip") {
    const left = bookedRemaining != null && bookedRemaining > 0 ? bookedRemaining : remaining;
    return (
      <Box role="timer" sx={{ ...PHONE_CHIP_SX, bgcolor: "warning.main", color: "warning.contrastText", fontWeight: 600 }}>
        <AccessTimeIcon sx={{ fontSize: 16 }} />
        {Math.ceil(left / 60)} min left
      </Box>
    );
  }

  const message =
    bookedRemaining == null
      ? `This session ends in ${formatRemaining(remaining)} — everyone will be disconnected automatically, and this room's documents will no longer be available. Download anything you need to keep.`
      : bookedRemaining > 0
        ? `Your booked time ends in ${formatRemaining(bookedRemaining)}. The room closes for everyone at the ${CAP_MINUTES}-minute limit, and its documents will no longer be available. Download anything you need to keep.`
        : `Your booked time is over. This room closes in ${formatRemaining(remaining)} for everyone, and its documents will no longer be available. Download anything you need to keep.`;

  return (
    <Box sx={{
      display: "flex", alignItems: "center", gap: 1.5,
      px: 2, py: 1.25, mb: 1,
      bgcolor: "warning.main", borderRadius: 1.5,
      animation: "pulse-border 1.8s ease-in-out infinite",
      "@keyframes pulse-border": {
        "0%, 100%": { boxShadow: `0 0 0 0 ${alpha(theme.palette.warning.main, 0.4)}` },
        "50%": { boxShadow: `0 0 0 6px ${alpha(theme.palette.warning.main, 0)}` },
      },
    }}>
      <AccessTimeIcon sx={{ color: "warning.contrastText", flexShrink: 0 }} />
      <Typography
        variant="body2"
        sx={{ color: "warning.contrastText", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
      >
        {message}
      </Typography>
    </Box>
  );
});

SessionEndingWarning.displayName = "SessionEndingWarning";

export default SessionEndingWarning;