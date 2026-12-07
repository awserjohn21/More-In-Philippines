// The one-line message that appears just above the call buttons, such as "The host muted you."
// with Unmute, or "Sound is paused." with Turn on. This runs when the host mutes you or the
// browser blocks sound. If it fails the message never shows, covers the buttons, or won't close.
import { Box, Button, IconButton, Snackbar, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import MicOffRoundedIcon from "@mui/icons-material/MicOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";

interface CallToastProps {
  open: boolean;
  message: string;
  severity: "error" | "info";
  action?: { label: string; run: () => void };
  /** null keeps it open until acted on. */
  autoHideMs?: number | null;
  onClose: () => void;
}

// Copied from MoreInLaw-Offline's GlobalToast so the two apps' calls read as one product:
// colour only in the icon square, dark card, sitting above the bar rather than over faces.
const TONE = {
  error: { color: "#D66B4F", icon: <MicOffRoundedIcon fontSize="small" /> },
  info: { color: "#F1E9D2", icon: <VolumeUpRoundedIcon fontSize="small" /> },
} as const;

export default function CallToast({ open, message, severity, action, autoHideMs = 6000, onClose }: CallToastProps) {
  const tone = TONE[severity];
  return (
    <Snackbar
      open={open}
      autoHideDuration={autoHideMs}
      onClose={(_, reason) => { if (reason !== "clickaway") onClose(); }}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      sx={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 104px) !important" }}
    >
      <Box
        role={severity === "error" ? "alert" : "status"}
        sx={{
          display: "flex", alignItems: "center", gap: 1.25,
          width: "min(440px, calc(100vw - 24px))",
          py: 1, pl: 1, pr: 0.5, borderRadius: "14px",
          bgcolor: "rgba(27,35,40,0.94)", backdropFilter: "blur(12px)",
          border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "0 12px 32px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.3)",
        }}
      >
        <Box sx={{
          flexShrink: 0, width: 32, height: 32, borderRadius: "10px",
          display: "grid", placeItems: "center",
          color: tone.color, bgcolor: tone.color + "24",
        }}>
          {tone.icon}
        </Box>
        <Typography sx={{ flex: 1, minWidth: 0, fontSize: 14, color: "#F2ECE4" }}>{message}</Typography>
        {action && (
          <Button size="small" onClick={() => { action.run(); onClose(); }} sx={{ flexShrink: 0, fontWeight: 600, color: "#F1E9D2" }}>
            {action.label}
          </Button>
        )}
        <IconButton aria-label="Dismiss" size="small" onClick={onClose} sx={{ color: "#A9B7BC" }}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Box>
    </Snackbar>
  );
}
