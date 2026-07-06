import {
  Box,
  Button,
  Typography,
  Alert,
  List,
  ListItem,
  ListItemText,
} from "@mui/material";
import MicIcon from "@mui/icons-material/Mic";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import RefreshIcon from "@mui/icons-material/Refresh";

interface RecoveryFallbackProps {
  lastErrorName?: string;
  attempted: string[];
  devices: MediaDeviceInfo[];
  onRetry: () => void;
  onAudioOnly: () => void;
  onNoMedia: () => void;
}

/**
 * Shown when MediaRecovery exhausts all five acquisition tiers.
 * Gives the user three escape hatches: retry, audio-only, or continue without media.
 */
export default function RecoveryFallback({
  lastErrorName,
  attempted,
  devices,
  onRetry,
  onAudioOnly,
  onNoMedia,
}: RecoveryFallbackProps) {
  const hasAudioDevice = devices.some((d) => d.kind === "audioinput");
  const errorLabel =
    lastErrorName === "NotAllowedError"
      ? "Camera/microphone access was denied."
      : lastErrorName === "NotFoundError"
      ? "No camera or microphone was found."
      : lastErrorName === "OverconstrainedError"
      ? "The selected device is no longer available."
      : lastErrorName === "NotReadableError"
      ? "Your camera or microphone is in use by another application."
      : "Could not access your camera or microphone.";

  return (
    <Box
      sx={{
        p: 2,
        border: "1px solid",
        borderColor: "error.main",
        borderRadius: 2,
        bgcolor: "background.paper",
      }}
    >
      <Alert severity="error" sx={{ mb: 2 }}>
        {errorLabel} All automatic recovery attempts have failed.
      </Alert>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Attempted: {attempted.join(" → ")}
      </Typography>

      {devices.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="caption" color="text.secondary">
            Detected devices:
          </Typography>
          <List dense disablePadding>
            {devices
              .filter((d) => d.kind !== "audiooutput")
              .map((d, i) => (
                <ListItem key={i} disableGutters sx={{ py: 0 }}>
                  <ListItemText
                    primary={d.label || `${d.kind} (${d.deviceId.slice(0, 8)}…)`}
                    slotProps={{
                      primary: { variant: "caption", color: "text.secondary" },
                    }}
                  />
                </ListItem>
              ))}
          </List>
        </Box>
      )}

      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <Button
          variant="contained"
          color="primary"
          size="small"
          startIcon={<RefreshIcon />}
          onClick={onRetry}
        >
          Retry
        </Button>

        {hasAudioDevice && (
          <Button
            variant="outlined"
            color="primary"
            size="small"
            startIcon={<MicIcon />}
            onClick={onAudioOnly}
          >
            Continue with audio only
          </Button>
        )}

        <Button
          variant="outlined"
          color="secondary"
          size="small"
          startIcon={<VideocamOffIcon />}
          onClick={onNoMedia}
        >
          Continue without media
        </Button>
      </Box>
    </Box>
  );
}
