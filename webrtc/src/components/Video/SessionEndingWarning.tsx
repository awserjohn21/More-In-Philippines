import { memo, useEffect, useReducer } from "react";
import { Box, Typography, alpha, useTheme } from "@mui/material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";

interface SessionEndingWarningProps {
  /** Wall-clock ms when the session will be force-ended, or null before the server's
   *  warning has arrived. */
  endsAt: number | null;
}

const formatRemaining = (totalSeconds: number) => {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

/**
 * Owns its own 1s tick, same reasoning as CallTimer: this banner can be on screen for the
 * full SESSION_WARNING_LEAD_SECS lead (5 minutes by default), so counting down via the
 * parent's state would re-render the whole VideoConference tree once a second for that
 * entire stretch, instead of just this one banner.
 *
 * Derived from a fixed `endsAt` deadline rather than a decrementing counter, so a dropped
 * tick (backgrounded tab, slow render) never permanently skews the displayed time — the
 * next tick just recomputes from Date.now() and catches back up.
 */
const SessionEndingWarning = memo(({ endsAt }: SessionEndingWarningProps) => {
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
        This session ends in {formatRemaining(remaining)} — everyone will be disconnected
        automatically, and this room's documents will no longer be available. Download
        anything you need to keep.
      </Typography>
    </Box>
  );
});

SessionEndingWarning.displayName = "SessionEndingWarning";

export default SessionEndingWarning;
