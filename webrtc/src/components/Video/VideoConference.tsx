import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import Peer from "peerjs";
import { v4 as uuidv4 } from "uuid";
import {
  Box,
  Typography,
  Avatar,
  IconButton,
  Button,
  Tooltip,
  Skeleton,
  Alert,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
} from "@mui/material";
import MicIcon from "@mui/icons-material/Mic";
import MicOffIcon from "@mui/icons-material/MicOff";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import CallEndIcon from "@mui/icons-material/CallEnd";
import SettingsIcon from "@mui/icons-material/Settings";
import ScreenShareIcon from "@mui/icons-material/ScreenShare";
import StopScreenShareIcon from "@mui/icons-material/StopScreenShare";
import CloseIcon from "@mui/icons-material/Close";
import DeviceSettingsDialog from "./DeviceSettingsDialog";
import { useCallTypes } from "../States/GlobalTypes";
import { PEER_CONFIG, PRESENCE_WS_URL } from "../../config/api";
import { stopAllLocalMediaTracks } from "../Utils/MediaTrackUtils";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { applyRnnoiseToStream } from "../Utils/NoiseSuppression";
import { applyVoiceEnhancementToStream } from "../Utils/VoiceEnhancement";

interface VideoChatProps {
  displayName: string;
  onEndCall: () => void;
  cameraDeviceId?: string;
  micDeviceId?: string;
  noiseCancellation?: boolean;
  voiceEnhancement?: boolean;
  onScreenShareChange?: (isSharing: boolean) => void;
}

interface PresenceMessage {
  type: string;
  from?: string;
  displayName?: string;
  message?: string;
  participants?: Record<string, string>;
}

type ConnectionQuality = "good" | "fair" | "poor" | "none";

const getInitials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

const formatElapsed = (s: number) => {
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const sec = (s % 60).toString().padStart(2, "0");
  return `${m}:${sec}`;
};

const VideoChat: React.FC<VideoChatProps> = ({
  displayName,
  onEndCall,
  cameraDeviceId,
  micDeviceId,
  noiseCancellation = true,
  voiceEnhancement = true,
  onScreenShareChange,
}) => {
  const { room } = useParams();

  const {
    localVideoRef,
    remotePeerIds,
    localStreamRef,
    videoRefs,
    localPeerId,
    peerRef,
    socketRef,
    setRemotePeerIds,
    setLocalPeerId,
    setPeers,
    participants,
    upsertParticipant,
    removeParticipant,
    clearParticipants,
  } = useCallTypes();

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [isCameraLoading, setIsCameraLoading] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Screen share state
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [spotlightPeerId, setSpotlightPeerId] = useState<string | null>(null);
  const [showSharePreview, setShowSharePreview] = useState(true);
  const [showAudioPrompt, setShowAudioPrompt] = useState(false);

  // Timer + quality
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [connQuality, setConnQuality] = useState<ConnectionQuality>("none");

  // Audio pipeline cleanup
  const rnnoiseCleanupRef = useRef<(() => void) | null>(null);
  const enhanceCleanupRef = useRef<(() => void) | null>(null);

  // Screen share refs
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraPreviewRef = useRef<HTMLVideoElement | null>(null);
  const screenShareAudioActiveRef = useRef(false);
  const spotlightPeerIdRef = useRef<string | null>(null);

  // Quality polling
  const qualityTimerRef = useRef<number | null>(null);
  const lastPacketsRef = useRef<{ lost: number; received: number } | null>(null);

  // Signaling / PeerJS state
  const wsReadyRef = useRef(false);
  const openPeerIdRef = useRef<string | null>(null);
  const peerReadyRef = useRef(false);
  const hasSentJoinRef = useRef(false);
  const pendingPeerIdsRef = useRef<Set<string>>(new Set());
  const joinRetryTimerRef = useRef<number | null>(null);
  const joinRetryCountRef = useRef(0);

  // Keep spotlight ref in sync for use inside ws closure.
  useEffect(() => { spotlightPeerIdRef.current = spotlightPeerId; }, [spotlightPeerId]);

  // Session timer.
  useEffect(() => {
    const interval = window.setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(interval);
  }, []);

  // Connection quality polling.
  useEffect(() => {
    if (qualityTimerRef.current) window.clearInterval(qualityTimerRef.current);
    lastPacketsRef.current = null;

    qualityTimerRef.current = window.setInterval(async () => {
      const connections = peerRef.current?.connections ?? {};
      const allConns = Object.values(connections).flat() as any[];
      const pc: RTCPeerConnection | undefined = allConns[0]?._pc;

      if (!pc) { setConnQuality(remotePeerIds.length === 0 ? "none" : "good"); return; }

      try {
        const stats = await pc.getStats();
        let lost = 0, received = 0;
        stats.forEach((r: RTCStats & Record<string, unknown>) => {
          if (r.type === "inbound-rtp" && r["kind"] === "video") {
            lost += (r["packetsLost"] as number) ?? 0;
            received += (r["packetsReceived"] as number) ?? 0;
          }
        });
        const prev = lastPacketsRef.current;
        lastPacketsRef.current = { lost, received };
        if (!prev) return;
        const total = (lost - prev.lost) + (received - prev.received);
        const lossRatio = total > 0 ? (lost - prev.lost) / total : 0;
        if (lossRatio < 0.02) setConnQuality("good");
        else if (lossRatio < 0.08) setConnQuality("fair");
        else setConnQuality("poor");
      } catch { /* stats not yet available */ }
    }, 5000);

    return () => { if (qualityTimerRef.current) window.clearInterval(qualityTimerRef.current); };
  }, [remotePeerIds]);

  // Attach camera preview stream whenever share preview becomes visible.
  useEffect(() => {
    if (isSharingScreen && showSharePreview && cameraStreamRef.current && cameraPreviewRef.current) {
      const el = cameraPreviewRef.current;
      el.srcObject = cameraStreamRef.current;
      el.muted = true;
      el.play().catch(console.warn);
    }
  }, [isSharingScreen, showSharePreview]);

  const toggleMute = () => {
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !t.enabled; });
    setIsMuted((m) => !m);
  };

  const toggleCamera = () => {
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = !t.enabled; });
    setIsCameraOff((c) => !c);
  };

  const replaceVideoTrackInPeers = (track: MediaStreamTrack) => {
    Object.values(peerRef.current?.connections ?? {}).forEach((conns) => {
      (conns as any[]).forEach((conn) => {
        const pc: RTCPeerConnection | undefined = conn._pc;
        if (!pc) return;
        pc.getSenders().find((s) => s.track?.kind === "video")?.replaceTrack(track);
      });
    });
  };

  const replaceAudioTrackInPeers = (track: MediaStreamTrack | null) => {
    Object.values(peerRef.current?.connections ?? {}).forEach((conns) => {
      (conns as any[]).forEach((conn) => {
        const pc: RTCPeerConnection | undefined = conn._pc;
        if (!pc) return;
        pc.getSenders().find((s) => s.track?.kind === "audio")?.replaceTrack(track);
      });
    });
  };

  const startScreenShare = async (withAudio: boolean) => {
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: withAudio });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenTrackRef.current = screenTrack;
      cameraStreamRef.current = localStreamRef.current;

      replaceVideoTrackInPeers(screenTrack);

      const screenAudioTrack = withAudio ? displayStream.getAudioTracks()[0] : undefined;
      if (screenAudioTrack) {
        replaceAudioTrackInPeers(screenAudioTrack);
        screenShareAudioActiveRef.current = true;
      }

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = new MediaStream([
          screenTrack,
          ...(localStreamRef.current?.getAudioTracks() ?? []),
        ]);
      }

      setIsSharingScreen(true);
      setSpotlightPeerId(openPeerIdRef.current);
      setShowSharePreview(true);

      socketRef.current?.send(JSON.stringify({
        type: "screen-share-start",
        room,
        from: openPeerIdRef.current,
        displayName,
      }));
      onScreenShareChange?.(true);

      screenTrack.onended = () => stopScreenShare();
    } catch (err: unknown) {
      if (err instanceof Error && err.name !== "NotAllowedError") {
        showAlert("Screen sharing failed. Check browser permissions.", "warning");
      }
    }
  };

  const stopScreenShare = () => {
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;

    const cameraTrack = localStreamRef.current?.getVideoTracks()[0];
    if (cameraTrack) replaceVideoTrackInPeers(cameraTrack);

    if (screenShareAudioActiveRef.current) {
      replaceAudioTrackInPeers(localStreamRef.current?.getAudioTracks()[0] ?? null);
      screenShareAudioActiveRef.current = false;
    }

    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }

    cameraStreamRef.current = null;
    setIsSharingScreen(false);
    setSpotlightPeerId(null);

    socketRef.current?.send(JSON.stringify({
      type: "screen-share-stop",
      room,
      from: openPeerIdRef.current,
    }));
    onScreenShareChange?.(false);
  };

  const callPeerIfReady = (peerId: string, stream: MediaStream) => {
    if (!peerRef.current || !peerReadyRef.current) { pendingPeerIdsRef.current.add(peerId); return; }
    if (Object.keys(peerRef.current.connections || {}).includes(peerId)) return;

    const call = peerRef.current.call(peerId, stream);
    call.on("stream", (remoteStream: MediaStream) => { attachStream(peerId, remoteStream); });
    call.on("error", (err: Error) => console.error("🛑 outgoing call err", err));
    call.on("close", () => console.log("❌ call closed with", peerId));
    setPeers((prev) => ({ ...prev, [peerId]: call }));
    setRemotePeerIds((ids) => Array.from(new Set([...ids, peerId])));
  };

  const trySendJoin = () => {
    if (hasSentJoinRef.current || !room || !openPeerIdRef.current || !wsReadyRef.current) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "join", room, peerId: openPeerIdRef.current, displayName: displayName || "Participant" }));
    hasSentJoinRef.current = true;
  };

  const forceSendJoin = () => {
    if (!room || !openPeerIdRef.current || !wsReadyRef.current) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "join", room, peerId: openPeerIdRef.current, displayName: displayName || "Participant" }));
  };

  useEffect(() => {
    stopAllLocalMediaTracks();
    clearParticipants();

    const ws = new WebSocket(`${PRESENCE_WS_URL}/ws/${room}`);
    socketRef.current = ws;

    ws.onopen = () => {
      wsReadyRef.current = true;
      trySendJoin();
      if (joinRetryTimerRef.current) window.clearInterval(joinRetryTimerRef.current);
      joinRetryCountRef.current = 0;
      joinRetryTimerRef.current = window.setInterval(() => {
        if (Object.keys(participants).length > 1 || joinRetryCountRef.current >= 5) {
          if (joinRetryTimerRef.current) { window.clearInterval(joinRetryTimerRef.current); joinRetryTimerRef.current = null; }
          return;
        }
        joinRetryCountRef.current += 1;
        forceSendJoin();
      }, 1500);
    };
    ws.onerror = (e) => console.error("🛑 WS error", e);
    ws.onclose = () => { wsReadyRef.current = false; };

    ws.onmessage = (ev) => {
      const msg: PresenceMessage = JSON.parse(ev.data);
      const { type, from } = msg;

      if (type === "room-full") {
        showAlert(msg.message || "Room is full", "warning");
        ws.close();
        return;
      }

      if (type === "room-participants") {
        const snapshot = msg.participants || {};
        clearParticipants();
        Object.entries(snapshot).forEach(([peerId, name]) => { upsertParticipant(peerId, name || "Participant"); });
        if (joinRetryTimerRef.current && Object.keys(snapshot).length > 1) {
          window.clearInterval(joinRetryTimerRef.current);
          joinRetryTimerRef.current = null;
        }
        return;
      }

      if (type === "screen-share-start" && from && from !== openPeerIdRef.current) {
        setSpotlightPeerId(from);
        return;
      }

      if (type === "screen-share-stop" && from) {
        setSpotlightPeerId((prev) => (prev === from ? null : prev));
        return;
      }

      if (type === "user-left" && from) {
        if (spotlightPeerIdRef.current === from) setSpotlightPeerId(null);
        const leftName = participants[from] || "Participant";
        showAlert(`${leftName} left the session`, "info");
        removeParticipant(from);
        setRemotePeerIds((ids) => ids.filter((id) => id !== from));
        setPeers((prev) => {
          const nextPeers = { ...prev };
          const connection = nextPeers[from] as { close?: () => void } | undefined;
          try { connection?.close?.(); } catch (err) { console.warn("Failed closing call for departed peer", err); }
          delete nextPeers[from];
          return nextPeers;
        });
        pendingPeerIdsRef.current.delete(from);
        return;
      }

      if (type !== "new-user" || !from || from === openPeerIdRef.current) return;

      upsertParticipant(from, msg.displayName || "Participant");
      showAlert(`${msg.displayName || "Participant"} joined the session`, "info");
      setRemotePeerIds((ids) => Array.from(new Set([...ids, from])));

      if (joinRetryTimerRef.current) { window.clearInterval(joinRetryTimerRef.current); joinRetryTimerRef.current = null; }

      const stream = localStreamRef.current;
      if (!stream || !peerReadyRef.current) { pendingPeerIdsRef.current.add(from); return; }
      callPeerIfReady(from, stream);
    };

    const myPeerId = uuidv4();
    setLocalPeerId(myPeerId);
    openPeerIdRef.current = myPeerId;
    upsertParticipant(myPeerId, displayName || "Participant");

    const peer = new Peer(myPeerId, { ...PEER_CONFIG, debug: 0 });
    peerRef.current = peer;

    peer.on("open", (id) => {
      if (id !== myPeerId) console.warn("⚠️ PeerJS id mismatch", { expected: myPeerId, actual: id });
      peerReadyRef.current = true;
      trySendJoin();
      const readyStream = localStreamRef.current;
      if (readyStream) {
        pendingPeerIdsRef.current.forEach((peerId) => callPeerIfReady(peerId, readyStream));
        pendingPeerIdsRef.current.clear();
      }
    });

    peer.on("call", (call) => {
      let waitAttempts = 0;
      const waitForLocalStream = () => {
        if (localStreamRef?.current) {
          call.answer(localStreamRef.current);
          call.on("stream", (remoteStream: MediaStream) => { attachStream(call.peer, remoteStream); });
          call.on("error", (err) => console.error("🛑 incoming call err", err));
          setPeers((prev) => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds((ids) => Array.from(new Set([...ids, call.peer])));
        } else if (waitAttempts < 30) {
          waitAttempts++;
          setTimeout(waitForLocalStream, 200);
        } else {
          // Camera unavailable — answer without local stream so we can still receive remote video.
          call.answer(new MediaStream());
          call.on("stream", (remoteStream: MediaStream) => { attachStream(call.peer, remoteStream); });
          call.on("error", (err) => console.error("🛑 incoming call err", err));
          setPeers((prev) => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds((ids) => Array.from(new Set([...ids, call.peer])));
        }
      };
      waitForLocalStream();
    });

    const videoConstraint = cameraDeviceId ? { deviceId: { ideal: cameraDeviceId } } : true;
    const audioConstraint: MediaTrackConstraints = {
      ...(micDeviceId ? { deviceId: { ideal: micDeviceId } } : {}),
      echoCancellation: true,
      autoGainControl: true,
      noiseSuppression: !noiseCancellation,
    };

    const startStream = (v: boolean | MediaTrackConstraints, a: boolean | MediaTrackConstraints) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        return Promise.reject(new Error("Camera/microphone access requires HTTPS or a local network connection."));
      }
      return navigator.mediaDevices.getUserMedia({ video: v, audio: a });
    };

    startStream(videoConstraint, audioConstraint)
      .catch(() => startStream(true, true))
      .catch(() => startStream(false, true))
      .then(async (rawStream) => {
        rnnoiseCleanupRef.current?.(); rnnoiseCleanupRef.current = null;
        enhanceCleanupRef.current?.(); enhanceCleanupRef.current = null;

        let stream = rawStream;
        if (noiseCancellation) {
          const { stream: processed, cleanup } = await applyRnnoiseToStream(rawStream);
          stream = processed; rnnoiseCleanupRef.current = cleanup;
        }
        if (voiceEnhancement) {
          const { stream: enhanced, cleanup } = await applyVoiceEnhancementToStream(stream);
          stream = enhanced; enhanceCleanupRef.current = cleanup;
        }

        const existing = localStreamRef.current;
        if (existing && existing !== stream) existing.getTracks().forEach((t) => t.stop());
        localStreamRef.current = stream;

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          localVideoRef.current.muted = true;
          localVideoRef.current.play().catch(console.warn);
        }

        setIsCameraLoading(false);
        pendingPeerIdsRef.current.forEach((peerId) => callPeerIfReady(peerId, stream));
        pendingPeerIdsRef.current.clear();
      })
      .catch((err) => {
        console.error("🛑 getUserMedia failed:", err);
        setIsCameraLoading(false);
        setCameraError("Camera access was denied. Click the camera icon in your browser's address bar, allow access, then refresh the page.");
      });

    return () => {
      screenTrackRef.current?.stop(); screenTrackRef.current = null;
      cameraStreamRef.current = null;
      enhanceCleanupRef.current?.(); enhanceCleanupRef.current = null;
      rnnoiseCleanupRef.current?.(); rnnoiseCleanupRef.current = null;
      stopAllLocalMediaTracks();
      if (peerRef?.current) { peerRef.current.destroy(); peerRef.current = null; }
      if (socketRef?.current) { socketRef.current.close(); socketRef.current = null; }
      if (joinRetryTimerRef.current) { window.clearInterval(joinRetryTimerRef.current); joinRetryTimerRef.current = null; }
      joinRetryCountRef.current = 0;
      if (openPeerIdRef.current) removeParticipant(openPeerIdRef.current);
      wsReadyRef.current = false; peerReadyRef.current = false;
      openPeerIdRef.current = null; hasSentJoinRef.current = false;
      pendingPeerIdsRef.current.clear();
    };
  }, [room]);

  const attachStream = (peerId: string, stream: MediaStream) => {
    const tryAttach = () => {
      const videoEl = videoRefs.current?.[peerId];
      if (videoEl) { videoEl.srcObject = stream; videoEl.play().catch(console.warn); }
      else { setTimeout(tryAttach, 200); }
    };
    tryAttach();
  };

  const participantList = Object.entries(participants);
  const isLocalSpotlighted = spotlightPeerId === localPeerId;

  const qualityColor: Record<ConnectionQuality, string> = { good: "success.main", fair: "warning.main", poor: "error.main", none: "text.disabled" };
  const qualityLabel: Record<ConnectionQuality, string> = { good: "Connection: Good", fair: "Connection: Fair", poor: "Connection: Poor", none: "No remote peers" };

  // Reusable name bar for video tiles.
  const NameBar = ({ children, small }: { children: React.ReactNode; small?: boolean }) => (
    <Box sx={{
      position: "absolute", bottom: 0, left: 0, right: 0,
      px: small ? 0.5 : 1, py: small ? 0.25 : 0.5,
      background: "linear-gradient(transparent, rgba(0,0,0,0.65))",
      display: "flex", alignItems: "center", gap: 0.5,
    }}>
      {children}
    </Box>
  );

  // Thumbnail tile used in spotlight strip.
  const ThumbnailTile = ({ id, isLocal }: { id: string; isLocal?: boolean }) => (
    <Box sx={{
      position: "relative", flex: "0 0 130px", aspectRatio: "16/9",
      bgcolor: "grey.900", borderRadius: 1.5, overflow: "hidden",
      ...(isLocal ? { outline: "2px solid", outlineColor: "primary.main", outlineOffset: "1px" } : {}),
      transition: "opacity 240ms ease",
    }}>
      {isLocal ? (
        <>
          <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          {isCameraOff && (
            <Box sx={{ position: "absolute", inset: 0, bgcolor: "grey.900", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 20 }} />
            </Box>
          )}
          <NameBar small>
            {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 12 }} />}
            <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600, fontSize: "0.6rem" }}>You</Typography>
          </NameBar>
        </>
      ) : (
        <>
          <video
            ref={(el) => { videoRefs.current = videoRefs.current || {}; videoRefs.current[id] = el; }}
            autoPlay playsInline
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
          <NameBar small>
            <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600, fontSize: "0.6rem" }}>
              {participants[id] || "Participant"}
            </Typography>
          </NameBar>
        </>
      )}
    </Box>
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      {cameraError && <Alert severity="error" sx={{ mb: 1 }}>{cameraError}</Alert>}

      {/* ── Video area ─────────────────────────────────────────── */}
      {spotlightPeerId ? (
        // SPOTLIGHT MODE
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
          {/* Main spotlight tile */}
          <Box sx={{
            position: "relative", width: "100%", aspectRatio: "16/9",
            bgcolor: "grey.900", borderRadius: 2, overflow: "hidden",
            transition: "all 240ms ease",
          }}>
            {isLocalSpotlighted ? (
              // Local is sharing — show screen share + camera preview bubble
              <>
                <video
                  ref={localVideoRef}
                  autoPlay playsInline muted
                  style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                />

                {/* Camera preview bubble */}
                {showSharePreview ? (
                  <Box sx={{
                    position: "absolute", bottom: 8, right: 8,
                    width: 130, aspectRatio: "16/9",
                    bgcolor: "grey.800", borderRadius: 1, overflow: "hidden",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.5)",
                  }}>
                    <video
                      ref={cameraPreviewRef}
                      autoPlay playsInline muted
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                    <Tooltip title="Hide camera preview">
                      <IconButton
                        size="small"
                        onClick={() => setShowSharePreview(false)}
                        sx={{ position: "absolute", top: 2, right: 2, bgcolor: "rgba(0,0,0,0.5)", color: "common.white", p: 0.25, "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
                      >
                        <CloseIcon sx={{ fontSize: 12 }} />
                      </IconButton>
                    </Tooltip>
                  </Box>
                ) : (
                  <Tooltip title="Show camera preview">
                    <IconButton
                      size="small"
                      onClick={() => setShowSharePreview(true)}
                      sx={{ position: "absolute", bottom: 8, right: 8, bgcolor: "rgba(0,0,0,0.45)", color: "common.white", "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
                    >
                      <VideocamIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}

                <NameBar>
                  {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 14 }} />}
                  <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600 }}>
                    Sharing screen · {displayName}
                  </Typography>
                </NameBar>
              </>
            ) : (
              // Remote peer is sharing — show their stream full-size
              <>
                {isCameraLoading ? (
                  <Skeleton variant="rectangular" sx={{ width: "100%", height: "100%", bgcolor: "grey.800" }} />
                ) : (
                  <video
                    ref={(el) => { videoRefs.current = videoRefs.current || {}; videoRefs.current[spotlightPeerId] = el; }}
                    autoPlay playsInline
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                  />
                )}
                <NameBar>
                  <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600 }}>
                    {participants[spotlightPeerId] || "Participant"}'s screen
                  </Typography>
                </NameBar>
              </>
            )}
          </Box>

          {/* Thumbnail strip */}
          <Box sx={{ display: "flex", gap: 1, overflowX: "auto", pb: 0.5 }}>
            {/* Local thumbnail — only when someone else is spotlighted */}
            {!isLocalSpotlighted && <ThumbnailTile id={localPeerId} isLocal />}

            {/* Remote thumbnails — all except the spotlighted one */}
            {remotePeerIds
              .filter((id) => id !== spotlightPeerId)
              .map((id) => <ThumbnailTile key={id} id={id} />)}

            {/* When local is spotlighted, show all remote thumbnails */}
            {isLocalSpotlighted && remotePeerIds.map((id) => <ThumbnailTile key={id} id={id} />)}
          </Box>
        </Box>
      ) : (
        // GRID MODE
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {/* Local tile */}
          <Box sx={{
            position: "relative", flex: "1 1 160px", minWidth: 0,
            aspectRatio: "16/9", bgcolor: "grey.900", borderRadius: 2, overflow: "hidden",
            outline: "2px solid", outlineColor: "primary.main", outlineOffset: "2px",
          }}>
            {isCameraLoading && (
              <Skeleton variant="rectangular" sx={{ position: "absolute", inset: 0, bgcolor: "grey.800", zIndex: 1 }} />
            )}
            <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            {isCameraOff && (
              <Box sx={{ position: "absolute", inset: 0, bgcolor: "grey.900", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 32 }} />
              </Box>
            )}
            <NameBar>
              {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 14 }} />}
              <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600 }}>
                You · {displayName}
              </Typography>
            </NameBar>
          </Box>

          {/* Remote tiles */}
          {remotePeerIds.map((peerId) => (
            <Box key={peerId} sx={{
              position: "relative", flex: "1 1 160px", minWidth: 0,
              aspectRatio: "16/9", bgcolor: "grey.900", borderRadius: 2, overflow: "hidden",
            }}>
              <video
                ref={(el) => { videoRefs.current = videoRefs.current || {}; videoRefs.current[peerId] = el; }}
                autoPlay playsInline
                style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
              />
              <NameBar>
                <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600 }}>
                  {participants[peerId] || "Participant"}
                </Typography>
              </NameBar>
            </Box>
          ))}
        </Box>
      )}

      {/* ── Controls bar ───────────────────────────────────────── */}
      <Box sx={{
        display: "flex", alignItems: "center", gap: 1,
        bgcolor: "background.paper", borderRadius: 2, py: 1, px: 1.5,
        boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
      }}>
        <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600, mr: "auto", fontVariantNumeric: "tabular-nums", minWidth: "3ch" }}>
          {formatElapsed(elapsedSeconds)}
        </Typography>

        <Tooltip title={isMuted ? "Unmute" : "Mute"}>
          <IconButton onClick={toggleMute} size="medium" sx={{ color: isMuted ? "error.main" : "text.primary", bgcolor: isMuted ? "error.light" : "grey.100", "&:hover": { bgcolor: isMuted ? "error.light" : "grey.200" } }}>
            {isMuted ? <MicOffIcon /> : <MicIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title={isCameraOff ? "Turn camera on" : "Turn camera off"}>
          <IconButton onClick={toggleCamera} size="medium" sx={{ color: isCameraOff ? "error.main" : "text.primary", bgcolor: isCameraOff ? "error.light" : "grey.100", "&:hover": { bgcolor: isCameraOff ? "error.light" : "grey.200" } }}>
            {isCameraOff ? <VideocamOffIcon /> : <VideocamIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title={isSharingScreen ? "Stop sharing" : "Share screen"}>
          <IconButton
            onClick={isSharingScreen ? stopScreenShare : () => setShowAudioPrompt(true)}
            size="medium"
            sx={{ color: isSharingScreen ? "primary.main" : "text.primary", bgcolor: isSharingScreen ? "primary.light" : "grey.100", "&:hover": { bgcolor: isSharingScreen ? "primary.light" : "grey.200" } }}
          >
            {isSharingScreen ? <StopScreenShareIcon /> : <ScreenShareIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title="Device settings">
          <IconButton onClick={() => setShowSettings(true)} size="medium" sx={{ color: "text.primary", bgcolor: "grey.100", "&:hover": { bgcolor: "grey.200" } }}>
            <SettingsIcon />
          </IconButton>
        </Tooltip>

        <Button
          variant="contained" color="error" size="large" startIcon={<CallEndIcon />}
          onClick={async () => {
            const confirmed = await showConfirm("End call?", "This will disconnect you from the session.", "End Call", "Cancel");
            if (confirmed) onEndCall();
          }}
          sx={{ ml: 1 }}
        >
          End Call
        </Button>

        {remotePeerIds.length > 0 && (
          <Tooltip title={qualityLabel[connQuality]}>
            <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: qualityColor[connQuality], ml: 0.5, flexShrink: 0 }} />
          </Tooltip>
        )}
      </Box>

      {/* ── Participant roster ─────────────────────────────────── */}
      {participantList.length > 0 && (
        <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, px: 0.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
            In this session ({participantList.length})
          </Typography>
          {participantList.map(([peerId, name]) => (
            <Box key={peerId} sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <Avatar sx={{ width: 24, height: 24, fontSize: "0.65rem", fontWeight: 700, bgcolor: peerId === localPeerId ? "primary.main" : "grey.400" }}>
                {getInitials(name)}
              </Avatar>
              <Typography variant="caption" color="text.secondary">{name}</Typography>
            </Box>
          ))}
        </Box>
      )}

      {/* ── Screen share audio prompt ──────────────────────────── */}
      <Dialog open={showAudioPrompt} maxWidth="xs" fullWidth onClose={() => setShowAudioPrompt(false)}>
        <DialogTitle sx={{ pb: 1 }}>Share your screen</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Do you want to share your computer's audio along with your screen?
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button
            variant="contained" fullWidth
            onClick={() => { setShowAudioPrompt(false); startScreenShare(false); }}
          >
            Screen only
          </Button>
          <Button
            variant="outlined" fullWidth
            onClick={() => { setShowAudioPrompt(false); startScreenShare(true); }}
          >
            Screen + audio
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── In-session device settings ─────────────────────────── */}
      <DeviceSettingsDialog
        open={showSettings}
        initialCameraId={cameraDeviceId}
        initialMicId={micDeviceId}
        onClose={() => setShowSettings(false)}
      />
    </Box>
  );
};

export default VideoChat;
