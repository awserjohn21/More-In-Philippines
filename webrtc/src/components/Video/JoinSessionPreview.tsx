import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Avatar,
  Box,
  Button,
  Checkbox,
  Dialog,
  FormControl,
  FormControlLabel,
  IconButton,
  MenuItem,
  Select,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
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
import { SLOT_MINUTES } from "../Client/Calendar/bookingAvailability";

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
  minHeight: { xs: 180, sm: 260 },
  aspectRatio: { xs: "4 / 3", sm: "16 / 9" },
  maxWidth: "100%",
  borderRadius: 3,
  // Without this the tile bleeds past its rounded corners and adds to the scroll height.
  overflow: "hidden",
} as const;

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
      <>
          <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1, px: { xs: 2, sm: 4 }, pt: 3, flexShrink: 0 }}>
        <Typography variant="h6" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>
          Virtual Consultation{counterpartName ? ` · ${viewerRole === 'lawyer' ? '' : 'Atty. '}${counterpartName}` : ""}
        </Typography>
        <IconButton onClick={onClose} sx={{ color: "rgba(251,243,234,0.7)", flexShrink: 0 }}>
          <CloseIcon />
        </IconButton>
      </Box>

      {/* Every child but the preview tile is pinned with `flexShrink: 0`, so the tile is the
          one thing that gives when the viewport is short — otherwise a 52px control button
          can be squeezed and clipped before the preview has given up any of its own height. */}
      <Box sx={{ px: { xs: 2, sm: 4 }, py: { xs: 2, sm: 3 }, display: "flex", flexDirection: "column", alignItems: "center", gap: 1.5, overflowY: "auto", overflowX: "hidden", flex: 1, minHeight: 0 }}>
        {videoEnabled && streamReady && !permissionError ? (
          <Box sx={{ ...previewTileSx, bgcolor: "rgba(251,243,234,0.12)" }}>
            <Box
              component="video"
              ref={videoRef}
              muted
              autoPlay
              playsInline
              sx={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }}
            />
          </Box>
        ) : (
          <Box
            sx={{
              ...previewTileSx,
              bgcolor: "rgba(251,243,234,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Avatar sx={{ width: { xs: 96, sm: 128 }, height: { xs: 96, sm: 128 }, bgcolor: "rgba(251,243,234,0.16)", color: "#FBF3EA", fontSize: "2rem" }}>
              You
            </Avatar>
          </Box>
        )}
        {/* Always mounted, only its visibility toggles. Rendering it conditionally
            made the content taller the moment the camera was switched off, which
            pushed the dialog past its max height and popped a scrollbar in and out
            on every toggle. Reserving the line keeps the height constant. */}
        <Typography
          variant="caption"
          aria-hidden={videoEnabled}
          sx={{ color: "rgba(251,243,234,0.6)", visibility: videoEnabled ? "hidden" : "visible", flexShrink: 0 }}
        >
          Camera is off
        </Typography>
        {permissionError && (
          <Typography variant="caption" color="error" sx={{ textAlign: "center" }}>
            {permissionError}
          </Typography>
        )}

        {/* gap 4 plus three 52px buttons runs to ~220px, which is most of a 320px phone once
            padding is taken out. Tighter below sm so it cannot be the thing that overflows. */}
        <Box sx={{ display: "flex", gap: { xs: 2.5, sm: 4 }, mt: 1, maxWidth: "100%", flexShrink: 0 }}>
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.75 }}>
            <IconButton
              onClick={() => setMicEnabled((v) => !v)}
              sx={{
                width: 52,
                height: 52,
                bgcolor: "rgba(251,243,234,0.12)",
                color: "#FBF3EA",
                boxShadow: micEnabled ? `0 0 0 ${2 + micLevel / 12}px rgba(95,160,133,${Math.min(0.5, micLevel / 130)})` : "none",
                transition: "box-shadow 90ms linear",
              }}
            >
              {micEnabled ? <MicIcon /> : <MicOffIcon />}
            </IconButton>
            <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.7)" }}>Audio</Typography>
            <Button
              size="small"
              disabled={!micEnabled || !streamReady}
              onClick={handleTestMic}
              sx={{ minWidth: 0, py: 0, color: "rgba(251,243,234,0.6)", textTransform: "none", fontSize: "0.7rem" }}
            >
              {micTesting ? (micTestPassed ? "Mic detected" : "Say something…") : "Test"}
            </Button>
          </Box>
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.75 }}>
            <IconButton
              onClick={() => setVideoEnabled((v) => !v)}
              sx={{ width: 52, height: 52, bgcolor: "rgba(251,243,234,0.12)", color: "#FBF3EA" }}
            >
              {videoEnabled ? <VideocamIcon /> : <VideocamOffIcon />}
            </IconButton>
            <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.7)" }}>Video</Typography>
          </Box>
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.75 }}>
            <IconButton
              onClick={() => setDeviceSettingsOpen(true)}
              sx={{ width: 52, height: 52, bgcolor: "rgba(251,243,234,0.12)", color: "#FBF3EA" }}
            >
              <SettingsIcon />
            </IconButton>
            <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.7)" }}>Settings</Typography>
          </Box>
        </Box>
        {micTestFailed && (
          <Typography variant="caption" color="error" sx={{ textAlign: "center" }}>
            No sound detected — check your mic
          </Typography>
        )}

        {/* Stacked below sm: two device pickers side by side leaves each too narrow to read a
            device name in, and long labels are what push a row like this past the viewport. */}
        <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 2, width: "100%", maxWidth: 640, mt: 1.5, flexShrink: 0 }}>
          <FormControl fullWidth sx={{ "& .MuiOutlinedInput-notchedOutline": { borderColor: "rgba(251,243,234,0.25)" } }}>
            <Select
              value={selectedMicId}
              onChange={(e) => setSelectedMicId(e.target.value)}
              displayEmpty
              startAdornment={<MicIcon fontSize="small" sx={{ mr: 1, color: "rgba(251,243,234,0.6)" }} />}
              sx={{ color: "#FBF3EA" }}
            >
              <MenuItem value="">{micDevices[0]?.label || "Built-in Microphone"}</MenuItem>
              {micDevices.map((d) => (
                <MenuItem key={d.deviceId} value={d.deviceId}>{d.label || "Microphone"}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl fullWidth sx={{ "& .MuiOutlinedInput-notchedOutline": { borderColor: "rgba(251,243,234,0.25)" } }}>
            <Select
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              displayEmpty
              startAdornment={<VideocamIcon fontSize="small" sx={{ mr: 1, color: "rgba(251,243,234,0.6)" }} />}
              sx={{ color: "#FBF3EA" }}
            >
              <MenuItem value="">{cameraDevices[0]?.label || "Built-in HD Camera"}</MenuItem>
              {cameraDevices.map((d) => (
                <MenuItem key={d.deviceId} value={d.deviceId}>{d.label || "Camera"}</MenuItem>
              ))}
            </Select>
          </FormControl>
        </Box>

      </Box>

      {/* The checkbox lives in the footer rather than the scrolling column above: it was
          costing ~54px of height that the preview could use, and the footer row had spare
          width. Wraps on a phone rather than squeezing the Start button. */}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", px: { xs: 2, sm: 4 }, pb: { xs: 2, sm: 3 }, gap: 1.5, flexShrink: 0 }}>
        <FormControlLabel
          sx={{ m: 0, color: "rgba(251,243,234,0.8)", flexShrink: 1, minWidth: 0 }}
          control={
            <Checkbox
              size="small"
              checked={alwaysShow}
              onChange={(e) => setAlwaysShow(e.target.checked)}
              sx={{ color: "rgba(251,243,234,0.5)", "&.Mui-checked": { color: "#FBF3EA" } }}
            />
          }
          label={<Typography variant="caption">Always show this preview when joining consultations</Typography>}
        />
        {/* The limit gets its own line: at the tail of the caption it was the easiest part to miss,
            and it is the one thing here that changes how the session behaves. */}
        <Box sx={{ display: "flex", flexDirection: "column", gap: 0.25, minWidth: 0 }}>
          <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.6)" }}>
            {[date, time].filter(Boolean).join(" · ")}{(date || time) ? " · " : ""}privileged &amp; confidential
          </Typography>
          <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.85)", fontWeight: 500, display: "flex", alignItems: "center", gap: 0.5 }}>
            <AccessTimeIcon sx={{ fontSize: 14, flexShrink: 0 }} />
            {SLOT_MINUTES}-minute limit · ends automatically, with a warning 5 minutes before
          </Typography>
        </Box>
        <Button
          variant="contained"
          size="large"
          onClick={handleStart}
          sx={{ bgcolor: "#D36E4F", "&:hover": { bgcolor: "#B85B3F" }, fontWeight: 600, px: 4, flexShrink: 0 }}
        >
          Start
        </Button>
      </Box>
      </>

      <DeviceSettingsDialog
        open={deviceSettingsOpen}
        initialCameraId={selectedCameraId}
        initialMicId={selectedMicId}
        onClose={handleCloseDeviceSettings}
      />
    </Dialog>
  );
}
