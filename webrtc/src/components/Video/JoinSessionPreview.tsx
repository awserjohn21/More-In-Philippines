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
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import MicIcon from "@mui/icons-material/Mic";
import MicOffIcon from "@mui/icons-material/MicOff";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import { readStoredUserName, writeStoredUserName } from "../Utils/SessionUserName";
import { fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";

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
 * Client-side pre-join preview — opens in place on whatever page ("Join now" on
 * the Dashboard, Bookings, etc.) without navigating away. Confirming here writes
 * the display name to the same sessionStorage key SessionPage.tsx reads, so the
 * real /session/:room page (unchanged) skips its own name dialog on arrival.
 */
export default function JoinSessionPreview({ open, room, counterpartName, date, time, onClose, viewerRole = 'client' }: JoinSessionPreviewProps) {
  const navigate = useNavigate();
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
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState("");
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [alwaysShow, setAlwaysShow] = useState(readAlwaysShowPreference);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [joinState, setJoinState] = useState<'preview' | 'waiting'>('preview');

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
  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    let cancelled = false;
    stopStream();
    setPermissionError(null);

    navigator.mediaDevices
      .getUserMedia({
        video: selectedCameraId ? { deviceId: { ideal: selectedCameraId } } : true,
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
    };
  // Re-runs only when the dialog opens or a device selection changes; enabled-toggles
  // are applied directly to existing tracks below without re-acquiring the stream.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedMicId, selectedCameraId]);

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
    const timeout = setTimeout(() => setMicTesting(false), 4000);
    return () => clearTimeout(timeout);
  }, [micTesting, micLevel]);

  const handleTestMic = () => {
    setMicTestPassed(false);
    setMicTesting(true);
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
    stopStream();
    setJoinState('waiting');
  };

  const handleEnterSession = () => {
    navigate(`/session/${room}${viewerRole === 'lawyer' ? '?role=admin' : ''}`);
  };

  return (
    <Dialog
      open={open}
      maxWidth="md"
      fullWidth
      onClose={onClose}
      slotProps={{ paper: { sx: { bgcolor: "#102D37", color: "#FBF3EA", borderRadius: 3 } } }}
    >
      {joinState === 'waiting' ? (
        // Waiting for admission screen
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, p: 6, minHeight: 400 }}>
          <CircularProgress sx={{ color: "#5FA97F" }} size={48} />
          <Box sx={{ textAlign: "center" }}>
            <Typography variant="h5" sx={{ fontWeight: 700, mb: 1 }}>
              Waiting for admission
            </Typography>
            <Typography variant="body2" sx={{ color: "rgba(251,243,234,0.7)" }}>
              The {viewerRole === 'lawyer' ? 'client' : 'lawyer'} will let you in shortly.
            </Typography>
          </Box>
          <Chip label={`Room ${room}`} variant="outlined" sx={{ color: "rgba(251,243,234,0.6)", borderColor: "rgba(251,243,234,0.3)" }} />
          <Button
            variant="outlined"
            size="small"
            onClick={() => { setJoinState('preview'); onClose?.(); }}
            sx={{ color: "rgba(251,243,234,0.7)", borderColor: "rgba(251,243,234,0.3)", mt: 2 }}
          >
            Cancel
          </Button>
        </Box>
      ) : (
        // Preview screen
        <>
          <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1, px: 4, pt: 3 }}>
        <Typography variant="h6" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>
          Virtual Consultation{counterpartName ? ` · ${viewerRole === 'lawyer' ? '' : 'Atty. '}${counterpartName}` : ""}
        </Typography>
        <IconButton onClick={onClose} sx={{ color: "rgba(251,243,234,0.7)", flexShrink: 0 }}>
          <CloseIcon />
        </IconButton>
      </Box>

      <Box sx={{ px: 4, py: 4, display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
        {videoEnabled && streamReady && !permissionError ? (
          <Box
            sx={{
              width: "100%",
              maxWidth: 640,
              aspectRatio: "16 / 10",
              borderRadius: 3,
              overflow: "hidden",
              bgcolor: "rgba(251,243,234,0.12)",
            }}
          >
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
              width: "100%",
              maxWidth: 640,
              aspectRatio: "16 / 10",
              borderRadius: 3,
              bgcolor: "rgba(251,243,234,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Avatar sx={{ width: 160, height: 160, bgcolor: "rgba(251,243,234,0.16)", color: "#FBF3EA", fontSize: "2rem" }}>
              You
            </Avatar>
          </Box>
        )}
        {!videoEnabled && (
          <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.6)" }}>
            Camera is off
          </Typography>
        )}
        {permissionError && (
          <Typography variant="caption" color="error" sx={{ textAlign: "center" }}>
            {permissionError}
          </Typography>
        )}

        <Box sx={{ display: "flex", gap: 4, mt: 1 }}>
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
        </Box>

        <Box sx={{ display: "flex", gap: 2, width: "100%", maxWidth: 640, mt: 1.5 }}>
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

        <FormControlLabel
          sx={{ alignSelf: "flex-start", mt: 0.5, color: "rgba(251,243,234,0.8)" }}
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
      </Box>

      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", px: 4, pb: 4, gap: 2 }}>
        <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.6)", minWidth: 0 }}>
          {[date, time].filter(Boolean).join(" · ")}{(date || time) ? " · " : ""}privileged &amp; confidential
        </Typography>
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
      )}
    </Dialog>
  );
}
