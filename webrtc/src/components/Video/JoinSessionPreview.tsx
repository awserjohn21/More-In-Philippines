import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  Avatar,
  Box,
  Button,
  Checkbox,
  Dialog,
  Divider,
  FormControlLabel,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
  type SxProps,
  type Theme,
} from "@mui/material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import MicIcon from "@mui/icons-material/Mic";
import MicOffIcon from "@mui/icons-material/MicOff";
import SettingsIcon from "@mui/icons-material/Settings";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import { readStoredUserName, writeStoredUserName } from "../Utils/SessionUserName";
import { writeStoredDevicePreference } from "../Utils/SessionDevicePreference";
import { fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { buildVideoConstraint } from "../Utils/buildVideoConstraint";
import DeviceSettingsDialog from "./DeviceSettingsDialog";
// The room's hard cap (`session_max_duration` in websockets/video_conference.rs) is kept equal to
// the booked slot, so the slot length is the number to show. A hardcoded "30" here outlived the
// cap's move to 50 and told clients their session would end twenty minutes early.
import { SESSION_BOOKED_MINUTES, SESSION_LEEWAY_MINUTES, SESSION_WARNING_LEAD_MINUTES } from "../Client/Calendar/bookingAvailability";

interface JoinSessionPreviewProps {
  open: boolean;
  room: string;
  /** Display name of the OTHER party in the call (the lawyer, from a client's
   *  view; the client, from a lawyer's view) — never the viewer's own name. */
  counterpartName?: string;
  date?: string;
  time?: string;
  onClose: () => void;
  /** Whose pre-join experience this is. Defaults to 'client' (original,
   *  unchanged behavior: "Atty. {counterpartName}" title, client auth
   *  namespace for own-name prefetch, plain /session/:room navigate).
   *  'lawyer' drops the "Atty." prefix (the counterpart here is a client),
   *  reads the lawyer auth namespace instead, and appends ?role=admin so
   *  SessionPage.tsx takes its existing admin path. */
  viewerRole?: 'client' | 'lawyer';
}

const ALWAYS_SHOW_KEY = "session.alwaysShowPreview";

export const readAlwaysShowPreference = () => {
  try {
    return localStorage.getItem(ALWAYS_SHOW_KEY) !== "false";
  } catch {
    return true;
  }
};

const writeAlwaysShowPreference = (value: boolean) => {
  try {
    localStorage.setItem(ALWAYS_SHOW_KEY, String(value));
  } catch {
    // No-op when localStorage is unavailable.
  }
};

/**
 * The self-view tile, shared by the camera-on and camera-off branches so they can't drift.
 *
 * Sized from its **height**, with the width derived by `aspect-ratio` — the reverse of the
 * usual `width: 100%` tile. This column is a flex container, so a width-driven box was the
 * one item that could absorb every overflow: it kept its width and collapsed vertically into
 * a letterbox strip whenever the dialog's chrome didn't fit a short viewport. Driving from
 * height means shrinking scales both axes together, so the preview stays in proportion at
 * every size and only gets smaller, never flatter.
 *
 * `minHeight` is the floor past which the content area scrolls instead — a scrollbar is the
 * right answer once the viewport genuinely cannot show a usable preview.
 *
 * The `height` is an ambition, not a promise: it is deliberately larger than a short viewport
 * can grant, and `flexShrink` brings it down to whatever the fixed chrome leaves over. That is
 * why overflow is structurally impossible here — the tile can only ever take up the slack.
 * 16/9 rather than 16/10 because it is the shape most webcams actually produce, so it buys
 * width at no cost in height and crops less of the frame.
 */
const previewTileSx = {
  flexShrink: 1,
  height: { xs: "44vh", sm: "min(600px, 60vh)" },
  minHeight: { xs: 180, sm: 220 },
  aspectRatio: { xs: "4 / 3", sm: "16 / 9" },
  maxWidth: "100%",
  borderRadius: 3,
  // Without this the tile bleeds past its rounded corners and adds to the scroll height.
  overflow: "hidden",
} as const;

/** The dialog's own colour, translucent, so controls laid over a bright camera image stay readable. */
const OVERLAY_BG = "rgba(16,45,55,0.72)";
const CONTROL_FG = "#FBF3EA";

/**
 * A mic or camera control on the preview: the on/off toggle, and a ▾ that lists the devices to
 * pick from. `selectedId` "" means the browser's default, shown as the first device ticked.
 */
function DeviceControl({
  on,
  onToggle,
  onIcon,
  offIcon,
  noun,
  devices,
  selectedId,
  onSelect,
  emptyLabel,
  toggleSx,
  extraItems,
}: {
  on: boolean;
  onToggle: () => void;
  onIcon: ReactNode;
  offIcon: ReactNode;
  noun: "microphone" | "camera";
  devices: MediaDeviceInfo[];
  selectedId: string;
  onSelect: (deviceId: string) => void;
  emptyLabel: string;
  toggleSx?: SxProps<Theme>;
  extraItems?: (close: () => void) => ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  const toggleLabel = `Turn ${on ? "off" : "on"} ${noun}`;
  const menuId = `join-preview-${noun}-menu`;

  return (
    <Box sx={{ display: "flex", alignItems: "center", bgcolor: OVERLAY_BG, borderRadius: 999, pr: 0.25 }}>
      <Tooltip title={toggleLabel}>
        <IconButton aria-label={toggleLabel} onClick={onToggle} sx={{ width: 48, height: 48, color: CONTROL_FG, ...toggleSx }}>
          {on ? onIcon : offIcon}
        </IconButton>
      </Tooltip>
      <Tooltip title={`Choose ${noun}`}>
        <IconButton
          aria-label={`Choose ${noun}`}
          aria-haspopup="menu"
          aria-controls={anchor ? menuId : undefined}
          aria-expanded={anchor ? "true" : undefined}
          onClick={(e) => setAnchor(e.currentTarget)}
          size="small"
          sx={{ color: CONTROL_FG, width: 28, height: 40 }}
        >
          <ArrowDropDownIcon />
        </IconButton>
      </Tooltip>
      <Menu id={menuId} anchorEl={anchor} open={!!anchor} onClose={close}>
        {devices.length === 0 && <MenuItem disabled>{emptyLabel}</MenuItem>}
        {devices.map((d, i) => {
          const checked = selectedId ? d.deviceId === selectedId : i === 0;
          return (
            <MenuItem
              key={d.deviceId || i}
              role="menuitemradio"
              aria-checked={checked}
              onClick={() => {
                onSelect(d.deviceId);
                close();
              }}
            >
              <ListItemIcon>{checked && <CheckIcon fontSize="small" />}</ListItemIcon>
              <ListItemText>{d.label || (noun === "microphone" ? "Microphone" : "Camera")}</ListItemText>
            </MenuItem>
          );
        })}
        {extraItems?.(close)}
      </Menu>
    </Box>
  );
}

/**
 * Client-side pre-join preview — opens in place on whatever page ("Join now" on
 * the Dashboard, Bookings, etc.) without navigating away. Confirming here writes
 * the display name to the same sessionStorage key SessionPage.tsx reads, so the
 * real /session/:room page (unchanged) skips its own name dialog on arrival.
 */
export default function JoinSessionPreview({ open, room, counterpartName, date, time, onClose, viewerRole = 'client' }: JoinSessionPreviewProps) {
  const navigate = useNavigate();
  const theme = useTheme();
  // Below sm the dialog's own 32px margins plus 32px of content padding left roughly 230px
  // for the preview, so the camera showed as a small letterbox. Full screen at this width.
  const isNarrow = useMediaQuery(theme.breakpoints.down("sm"));
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | undefined>(undefined);

  const [micEnabled, setMicEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [streamReady, setStreamReady] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micTesting, setMicTesting] = useState(false);
  const [micTestPassed, setMicTestPassed] = useState(false);
  const [micTestFailed, setMicTestFailed] = useState(false);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState("");
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [alwaysShow, setAlwaysShow] = useState(readAlwaysShowPreference);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [deviceSettingsOpen, setDeviceSettingsOpen] = useState(false);
  // Bumped whenever Device Settings closes, so the acquire effect below re-runs
  // even when the same devices were re-selected (no id change to key off of) —
  // otherwise the preview stream, stopped to free the devices for the settings
  // dialog, would never come back.
  const [deviceRefreshTick, setDeviceRefreshTick] = useState(0);

  const stopLevelMeter = () => {
    if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current);
    rafRef.current = undefined;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setMicLevel(0);
  };

  const stopStream = () => {
    stopLevelMeter();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStreamReady(false);
  };

  // Acquire (or re-acquire, on device change) the preview stream while the dialog is open.
  // Also released while Device Settings is open on top of it — both dialogs acquiring the
  // same physical camera/mic at once is exactly the concurrent-getUserMedia conflict
  // DeviceSettingsDialog's own comments describe fixing for the in-call case.
  useEffect(() => {
    if (!open || deviceSettingsOpen) {
      stopStream();
      return;
    }
    let cancelled = false;
    stopStream();
    setPermissionError(null);
    // A device switch invalidates any prior test result — otherwise "Mic detected"
    // stays displayed for a mic that was never actually tested.
    setMicTesting(false);
    setMicTestPassed(false);
    setMicTestFailed(false);

    navigator.mediaDevices
      .getUserMedia({
        // Same constraint the call itself will use, so the camera isn't opened at one format here
        // and reopened at another seconds later — which on a phone is wasted work at exactly the
        // moment the user is deciding whether this app feels responsive.
        video: buildVideoConstraint({ cameraDeviceId: selectedCameraId }),
        audio: selectedMicId ? { deviceId: { ideal: selectedMicId } } : true,
      })
      .then(async (stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        stream.getAudioTracks().forEach((t) => (t.enabled = micEnabled));
        stream.getVideoTracks().forEach((t) => (t.enabled = videoEnabled));
        // Don't touch videoRef.current here — the <video> element only mounts once
        // streamReady flips true (it's behind that conditional in the JSX below), so
        // the ref is still null at this point. A separate effect attaches the stream
        // once the element actually exists.
        setStreamReady(true);

        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        setMicDevices(devices.filter((d) => d.kind === "audioinput"));
        setCameraDevices(devices.filter((d) => d.kind === "videoinput"));
      })
      .catch(() => {
        if (!cancelled) setPermissionError("Camera/mic access denied. Check your browser permissions.");
      });

    return () => {
      cancelled = true;
      // Releases on unmount too, not just when `open` flips false. This effect used to
      // rely on re-running with `open === false` to call `stopStream`, which never happens
      // if the component unmounts while open — so dismissing the preview left the webcam
      // light on until the tab closed.
      stopStream();
    };
  // Re-runs when the dialog opens, Device Settings closes (deviceRefreshTick), or a
  // device selection changes; enabled-toggles are applied directly to existing tracks
  // below without re-acquiring the stream.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, deviceSettingsOpen, deviceRefreshTick, selectedMicId, selectedCameraId]);

  useEffect(() => {
    streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = micEnabled));
  }, [micEnabled]);

  useEffect(() => {
    streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = videoEnabled));
  }, [videoEnabled]);

  // The <video> element only mounts once streamReady is true (see the JSX condition
  // below), so attaching the stream has to happen here, after it's actually in the DOM —
  // not inside the getUserMedia callback above, where the ref is still null.
  useEffect(() => {
    if (streamReady && videoEnabled && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [streamReady, videoEnabled]);

  // Live mic level, for the glow around the Audio button — reads the real stream
  // (silence while muted, since a disabled track's samples are zeroed), so this
  // doubles as visual proof the selected mic is actually picking up sound.
  useEffect(() => {
    if (!streamReady || !streamRef.current) {
      stopLevelMeter();
      return;
    }
    const ctx = new AudioContext();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(streamRef.current);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buffer = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(buffer);
      const avg = buffer.reduce((sum, v) => sum + v, 0) / buffer.length;
      setMicLevel(Math.min(100, (avg / 60) * 100));
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => stopLevelMeter();
  }, [streamReady]);

  // Explicit "Test" affordance: watches the live level for a few seconds and
  // reports a clear pass/fail, rather than relying on the passive glow alone.
  useEffect(() => {
    if (!micTesting) return;
    if (micLevel > 15) {
      setMicTestPassed(true);
      return;
    }
    const timeout = setTimeout(() => {
      setMicTesting(false);
      setMicTestFailed(true);
    }, 4000);
    return () => clearTimeout(timeout);
  }, [micTesting, micLevel]);

  const handleTestMic = () => {
    setMicTestPassed(false);
    setMicTestFailed(false);
    setMicTesting(true);
  };

  const handleCloseDeviceSettings = (selected: {
    cameraId: string;
    micId: string;
    noiseCancel: boolean;
    voiceEnhance: boolean;
  }) => {
    setDeviceSettingsOpen(false);
    setSelectedCameraId(selected.cameraId);
    setSelectedMicId(selected.micId);
    setDeviceRefreshTick((t) => t + 1);
  };

  useEffect(() => {
    if (!open) return;
    const stored = readStoredUserName(room);
    if (stored) return;
    const accountInfo = getNamespacedAccountInfo(viewerRole);
    const hexPubkey = accountInfo?.pubkey as string | undefined;
    if (!hexPubkey) return;
    fetchMetadata(hexPubkey)
      .then((meta) => {
        const name = meta?.display_name || meta?.name;
        if (name?.trim()) writeStoredUserName(room, name.trim());
      })
      .catch(() => { /* silent fallback — SessionPage's own dialog asks if this never resolves */ });
  }, [open, room, viewerRole]);

  const handleStart = () => {
    writeAlwaysShowPreference(alwaysShow);
    writeStoredDevicePreference(room, { micEnabled, videoEnabled });
    stopStream();
    navigate(`/session/${room}${viewerRole === 'lawyer' ? '?role=admin' : ''}`);
  };

  const sessionLine = `${[date, time].filter(Boolean).join(" · ")}${date || time ? " · " : ""}Privileged & confidential`;
  const micTestMessage = micTestFailed
    ? "No sound detected — check your mic"
    : micTesting
      ? micTestPassed
        ? "Mic detected"
        : "Say something…"
      : null;

  return (
    <Dialog
      open={open}
      maxWidth="md"
      fullWidth
      fullScreen={isNarrow}
      onClose={onClose}
      slotProps={{
        paper: {
          // Bounds the dialog to the viewport and gives it an explicit flex column so
          // only the middle content area scrolls when it doesn't fit — header and the
          // Start button stay pinned. Previously unbounded, so MUI's default overflow
          // on the whole Paper scrolled the header/CTA along with everything else.
          //
          // `overflowX: hidden` is the guard against the sideways swipe: nothing in a
          // dialog this size should ever scroll horizontally, so clip it at the boundary
          // rather than chasing whichever child overshoots.
          sx: {
            bgcolor: "#102D37",
            color: "#FBF3EA",
            borderRadius: isNarrow ? 0 : 3,
            display: "flex",
            flexDirection: "column",
            maxHeight: isNarrow ? "100%" : "95vh",
            overflowX: "hidden",
          },
        },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1, px: { xs: 2, sm: 4 }, pt: 3, flexShrink: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            Virtual Consultation{counterpartName ? ` · ${viewerRole === 'lawyer' ? '' : 'Atty. '}${counterpartName}` : ""}
          </Typography>
          <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.6)" }}>
            {sessionLine}
          </Typography>
        </Box>
        <IconButton onClick={onClose} aria-label="Close" sx={{ color: "rgba(251,243,234,0.7)", flexShrink: 0 }}>
          <CloseIcon />
        </IconButton>
      </Box>

      {/* The preview tile is the only child that gives when the viewport is short (see
          previewTileSx); the controls and every message sit on top of it, so nothing under the
          preview grows when the camera is toggled, a mic is tested or permission is refused. */}
      <Box sx={{ px: { xs: 2, sm: 4 }, py: 2, display: "flex", flexDirection: "column", alignItems: "center", gap: 1.5, overflowY: "auto", overflowX: "hidden", flex: 1, minHeight: 0 }}>
        <Box sx={{ ...previewTileSx, position: "relative", bgcolor: videoEnabled && streamReady && !permissionError ? "rgba(251,243,234,0.12)" : "rgba(251,243,234,0.08)" }}>
          {videoEnabled && streamReady && !permissionError ? (
            <Box
              component="video"
              ref={videoRef}
              muted
              autoPlay
              playsInline
              sx={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }}
            />
          ) : (
            <Box sx={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1, px: 2, pb: 7 }}>
              <Avatar sx={{ width: { xs: 80, sm: 112 }, height: { xs: 80, sm: 112 }, bgcolor: "rgba(251,243,234,0.16)", color: "#FBF3EA", fontSize: "1.75rem" }}>
                You
              </Avatar>
              {permissionError ? (
                <Typography variant="caption" color="error" sx={{ textAlign: "center" }}>
                  {permissionError}
                </Typography>
              ) : !videoEnabled ? (
                <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.6)" }}>
                  Camera is off
                </Typography>
              ) : null}
            </Box>
          )}

          {micTestMessage && (
            <Typography
              role="status"
              variant="caption"
              sx={{
                position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)",
                px: 1.5, py: 0.5, borderRadius: 999, bgcolor: OVERLAY_BG, whiteSpace: "nowrap",
                color: micTestFailed ? "error.light" : CONTROL_FG,
              }}
            >
              {micTestMessage}
            </Typography>
          )}

          <Box sx={{ position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)", display: "flex", gap: { xs: 1, sm: 1.5 } }}>
            <DeviceControl
              noun="microphone"
              on={micEnabled}
              onToggle={() => setMicEnabled((v) => !v)}
              onIcon={<MicIcon />}
              offIcon={<MicOffIcon />}
              devices={micDevices}
              selectedId={selectedMicId}
              onSelect={setSelectedMicId}
              emptyLabel="No microphones found"
              // The live level ring: visual proof the selected mic is picking up sound.
              toggleSx={{
                boxShadow: micEnabled ? `0 0 0 ${2 + micLevel / 12}px rgba(95,160,133,${Math.min(0.5, micLevel / 130)})` : "none",
                transition: "box-shadow 90ms linear",
              }}
              extraItems={(close) => [
                <Divider key="divider" />,
                <MenuItem
                  key="test"
                  disabled={!micEnabled || !streamReady}
                  onClick={() => {
                    close();
                    handleTestMic();
                  }}
                >
                  <ListItemIcon />
                  <ListItemText>Test microphone</ListItemText>
                </MenuItem>,
              ]}
            />
            <DeviceControl
              noun="camera"
              on={videoEnabled}
              onToggle={() => setVideoEnabled((v) => !v)}
              onIcon={<VideocamIcon />}
              offIcon={<VideocamOffIcon />}
              devices={cameraDevices}
              selectedId={selectedCameraId}
              onSelect={setSelectedCameraId}
              emptyLabel="No cameras found"
            />
            <Tooltip title="Settings">
              <IconButton
                aria-label="Device settings"
                onClick={() => setDeviceSettingsOpen(true)}
                sx={{ width: 48, height: 48, bgcolor: OVERLAY_BG, color: CONTROL_FG, "&:hover": { bgcolor: OVERLAY_BG } }}
              >
                <SettingsIcon />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        {/* The limit gets its own line: it is the one thing here that changes how the session behaves. */}
        <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.85)", fontWeight: 500, display: "flex", alignItems: "center", gap: 0.5, flexShrink: 0, textAlign: "center" }}>
          <AccessTimeIcon sx={{ fontSize: 14, flexShrink: 0 }} />
          {SESSION_BOOKED_MINUTES}-minute limit · a warning {SESSION_WARNING_LEAD_MINUTES} minutes before · the room closes at {SESSION_BOOKED_MINUTES + SESSION_LEEWAY_MINUTES} minutes
        </Typography>
      </Box>

      <Box
        sx={{
          display: "flex",
          flexDirection: { xs: "column", sm: "row" },
          alignItems: { xs: "stretch", sm: "center" },
          justifyContent: "space-between",
          gap: 1.5,
          px: { xs: 2, sm: 4 },
          py: { xs: 1.5, sm: 2 },
          borderTop: "1px solid rgba(251,243,234,0.12)",
          flexShrink: 0,
        }}
      >
        <FormControlLabel
          sx={{ m: 0, color: "rgba(251,243,234,0.8)" }}
          control={
            <Checkbox
              size="small"
              checked={alwaysShow}
              onChange={(e) => setAlwaysShow(e.target.checked)}
              sx={{ color: "rgba(251,243,234,0.5)", "&.Mui-checked": { color: "#FBF3EA" } }}
            />
          }
          label={<Typography variant="caption">Always show this preview</Typography>}
        />
        <Button
          variant="contained"
          size="large"
          endIcon={<ArrowForwardIcon />}
          onClick={handleStart}
          sx={{ bgcolor: "#D36E4F", "&:hover": { bgcolor: "#B85B3F" }, fontWeight: 600, px: 3, width: { xs: "100%", sm: "auto" } }}
        >
          Start consultation
        </Button>
      </Box>

      <DeviceSettingsDialog
        open={deviceSettingsOpen}
        initialCameraId={selectedCameraId}
        initialMicId={selectedMicId}
        onClose={handleCloseDeviceSettings}
        compact
      />
    </Dialog>
  );
}
