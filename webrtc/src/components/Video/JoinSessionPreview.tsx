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
  lawyerName?: string;
  date?: string;
  time?: string;
  onClose: () => void;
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
export default function JoinSessionPreview({ open, room, lawyerName, date, time, onClose }: JoinSessionPreviewProps) {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [micEnabled, setMicEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState("");
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [alwaysShow, setAlwaysShow] = useState(readAlwaysShowPreference);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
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
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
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

  useEffect(() => {
    if (!open) return;
    const stored = readStoredUserName(room);
    if (stored) return;
    const accountInfo = getNamespacedAccountInfo("client");
    const hexPubkey = accountInfo?.pubkey as string | undefined;
    if (!hexPubkey) return;
    fetchMetadata(hexPubkey)
      .then((meta) => {
        const name = meta?.display_name || meta?.name;
        if (name?.trim()) writeStoredUserName(room, name.trim());
      })
      .catch(() => { /* silent fallback — SessionPage's own dialog asks if this never resolves */ });
  }, [open, room]);

  const handleStart = () => {
    writeAlwaysShowPreference(alwaysShow);
    stopStream();
    navigate(`/session/${room}`);
  };

  return (
    <Dialog
      open={open}
      maxWidth="xs"
      fullWidth
      onClose={onClose}
      slotProps={{ paper: { sx: { bgcolor: "#102D37", color: "#FBF3EA", borderRadius: 3 } } }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1, px: 2.5, pt: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>
          Virtual Consultation{lawyerName ? ` · Atty. ${lawyerName}` : ""}
        </Typography>
        <IconButton size="small" onClick={onClose} sx={{ color: "rgba(251,243,234,0.7)", flexShrink: 0 }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      <Box sx={{ px: 3, py: 3, display: "flex", flexDirection: "column", alignItems: "center", gap: 1.5 }}>
        <Box
          sx={{
            width: 120,
            height: 120,
            borderRadius: "50%",
            overflow: "hidden",
            bgcolor: "rgba(251,243,234,0.12)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {videoEnabled && streamRef.current && !permissionError ? (
            <Box
              component="video"
              ref={videoRef}
              muted
              autoPlay
              playsInline
              sx={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }}
            />
          ) : (
            <Avatar sx={{ width: 120, height: 120, bgcolor: "rgba(251,243,234,0.16)", color: "#FBF3EA", fontSize: "1.5rem" }}>
              You
            </Avatar>
          )}
        </Box>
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

        <Box sx={{ display: "flex", gap: 3, mt: 1 }}>
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.5 }}>
            <IconButton
              onClick={() => setMicEnabled((v) => !v)}
              sx={{
                width: 44,
                height: 44,
                bgcolor: micEnabled ? "rgba(251,243,234,0.12)" : "rgba(211,110,79,0.25)",
                color: micEnabled ? "#FBF3EA" : "#D36E4F",
              }}
            >
              {micEnabled ? <MicIcon /> : <MicOffIcon />}
            </IconButton>
            <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.7)" }}>Audio</Typography>
          </Box>
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.5 }}>
            <IconButton
              onClick={() => setVideoEnabled((v) => !v)}
              sx={{
                width: 44,
                height: 44,
                bgcolor: videoEnabled ? "rgba(251,243,234,0.12)" : "rgba(211,110,79,0.25)",
                color: videoEnabled ? "#FBF3EA" : "#D36E4F",
              }}
            >
              {videoEnabled ? <VideocamIcon /> : <VideocamOffIcon />}
            </IconButton>
            <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.7)" }}>Video</Typography>
          </Box>
        </Box>

        <Box sx={{ display: "flex", gap: 1, width: "100%", mt: 1.5 }}>
          <FormControl fullWidth size="small" sx={{ "& .MuiOutlinedInput-notchedOutline": { borderColor: "rgba(251,243,234,0.25)" } }}>
            <Select
              value={selectedMicId}
              onChange={(e) => setSelectedMicId(e.target.value)}
              displayEmpty
              sx={{ color: "#FBF3EA" }}
            >
              <MenuItem value="">{micDevices[0]?.label || "Built-in Microphone"}</MenuItem>
              {micDevices.map((d) => (
                <MenuItem key={d.deviceId} value={d.deviceId}>{d.label || "Microphone"}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl fullWidth size="small" sx={{ "& .MuiOutlinedInput-notchedOutline": { borderColor: "rgba(251,243,234,0.25)" } }}>
            <Select
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              displayEmpty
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
              sx={{ color: "rgba(251,243,234,0.5)", "&.Mui-checked": { color: "#D36E4F" } }}
            />
          }
          label={<Typography variant="caption">Always show this preview when joining consultations</Typography>}
        />
      </Box>

      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", px: 2.5, pb: 2.5, gap: 2 }}>
        <Typography variant="caption" sx={{ color: "rgba(251,243,234,0.6)", minWidth: 0 }}>
          {[date, time].filter(Boolean).join(" · ")}{(date || time) ? " · " : ""}privileged &amp; confidential
        </Typography>
        <Button
          variant="contained"
          onClick={handleStart}
          sx={{ bgcolor: "#D36E4F", "&:hover": { bgcolor: "#B85B3F" }, fontWeight: 600, px: 3, flexShrink: 0 }}
        >
          Start
        </Button>
      </Box>
    </Dialog>
  );
}
