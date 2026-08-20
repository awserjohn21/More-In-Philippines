import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import Peer from "peerjs";
import { v4 as uuidv4 } from "uuid";
import {
  Box,
  Chip,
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
import FullscreenIcon from "@mui/icons-material/Fullscreen";
import FullscreenExitIcon from "@mui/icons-material/FullscreenExit";
import MeetingRoomIcon from "@mui/icons-material/MeetingRoom";
import GavelIcon from "@mui/icons-material/Gavel";
import CircularProgress from "@mui/material/CircularProgress";
import DeviceSettingsDialog from "./DeviceSettingsDialog";
import RecoveryFallback from "./RecoveryFallback";
import { useCallTypes } from "../States/GlobalTypes";
import { useTokenState } from "../States/AuthStates";
import { PEER_CONFIG, PRESENCE_WS_URL } from "../../config/api";
import { stopAllLocalMediaTracks } from "../Utils/MediaTrackUtils";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { applyRnnoiseToStream } from "../Utils/NoiseSuppression";
import { applyVoiceEnhancementToStream } from "../Utils/VoiceEnhancement";
import { acquireWithRecovery, MediaUnrecoverableError } from "../Utils/MediaRecovery";
import type { RecoverySnapshot } from "../Utils/SessionRecovery";

interface VideoChatProps {
  displayName: string;
  onEndCall: () => void;
  cameraDeviceId?: string;
  micDeviceId?: string;
  noiseCancellation?: boolean;
  voiceEnhancement?: boolean;
  onScreenShareChange?: (isSharing: boolean) => void;
  role?: string | null;
  onLobbyStateChange?: (state: LobbyState) => void;
}

interface PresenceMessage {
  type: string;
  from?: string;
  displayName?: string;
  message?: string;
  participants?: Record<string, string>;
  /** Stable Nostr identity of the peer named in `from`/join payloads — used to key
   * pairwise room-chat MLS lines. May be absent/null for older clients. */
  npub?: string | null;
  /** Parallel to `participants` on the "room-participants" snapshot message. */
  participantNpubs?: Record<string, string | null>;
}

type LobbyState = "joining" | "waiting" | "admitted" | "denied" | "full" | "unreachable";

type ConnectionQuality = "good" | "fair" | "poor" | "none";

const getInitials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

const formatElapsed = (s: number) => {
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const sec = (s % 60).toString().padStart(2, "0");
  return `${m}:${sec}`;
};

const NameBar = ({ children, small }: { children: React.ReactNode; small?: boolean }) => (
  <Box sx={{
    position: "absolute", bottom: 0, left: 0, right: 0,
    px: small ? 0.5 : 1, py: small ? 0.25 : 0.5,
    background: "linear-gradient(transparent, rgba(0,0,0,0.82))",
    display: "flex", alignItems: "center", gap: 0.5,
  }}>
    {children}
  </Box>
);

interface ThumbnailTileProps {
  id: string;
  isLocal?: boolean;
  attachVideoRef?: (id: string, el: HTMLVideoElement | null) => void;
  displayName?: string;
  isActiveSpeaker?: boolean;
  localStreamReady?: boolean;
  attachLocalVideo?: (el: HTMLVideoElement | null) => void;
  isCameraOff?: boolean;
  isMuted?: boolean;
  // Whether the *remote* video element should start muted. Mobile browsers block
  // unmuted autoplay; attaching muted lets the picture render, then a single user
  // gesture (see the "Tap to enable sound" affordance) flips this to false.
  remoteMuted?: boolean;
}

interface RemoteGridTileProps {
  peerId: string;
  attachVideoRef: (id: string, el: HTMLVideoElement | null) => void;
  displayName: string;
  isActiveSpeaker: boolean;
  remoteMuted: boolean;
}

const RemoteGridTile = React.memo(({ peerId, attachVideoRef, displayName, isActiveSpeaker, remoteMuted }: RemoteGridTileProps) => {
  const videoRef = useCallback(
    (el: HTMLVideoElement | null) => attachVideoRef(peerId, el),
    [peerId, attachVideoRef],
  );
  return (
    <Box sx={{
      position: "relative", flex: "1 1 160px", minWidth: 0,
      aspectRatio: "16/9", bgcolor: "grey.900", borderRadius: 2, overflow: "hidden",
      animation: "tile-enter 320ms cubic-bezier(0.34,1.56,0.64,1)",
      "@keyframes tile-enter": {
        from: { opacity: 0, transform: "scale(0.94) translateY(6px)" },
        to:   { opacity: 1, transform: "scale(1) translateY(0)" },
      },
      "@media (prefers-reduced-motion: reduce)": { animation: "none" },
    }}>
      <video
        ref={videoRef}
        autoPlay playsInline muted={remoteMuted}
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
      />
      <NameBar>
        <Typography variant="body2" sx={{ color: "common.white", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
          {displayName}
        </Typography>
      </NameBar>
      <Box sx={{
        position: "absolute", inset: 0, borderRadius: "inherit",
        border: "2.5px solid", borderColor: "success.main",
        pointerEvents: "none", zIndex: 2,
        opacity: isActiveSpeaker ? 1 : 0,
        transition: "opacity 150ms ease",
      }} />
    </Box>
  );
});

const ThumbnailTile = React.memo(({
  id, isLocal,
  attachVideoRef, displayName, isActiveSpeaker,
  localStreamReady, attachLocalVideo, isCameraOff, isMuted, remoteMuted,
}: ThumbnailTileProps) => {
  const videoRef = useCallback(
    (el: HTMLVideoElement | null) => attachVideoRef?.(id, el),
    [id, attachVideoRef],
  );
  return (
    <Box sx={{
      position: "relative", flex: "0 0 clamp(90px, 13vw, 150px)", aspectRatio: "16/9",
      bgcolor: "grey.900", borderRadius: 1.5, overflow: "hidden",
      ...(isLocal ? { outline: "2px solid", outlineColor: "primary.main", outlineOffset: "1px" } : {}),
      transition: "opacity 240ms ease",
      ...(!isLocal ? {
        animation: "tile-enter 320ms cubic-bezier(0.34,1.56,0.64,1)",
        "@keyframes tile-enter": {
          from: { opacity: 0, transform: "scale(0.94) translateY(6px)" },
          to:   { opacity: 1, transform: "scale(1) translateY(0)" },
        },
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
      } : {}),
    }}>
      {isLocal ? (
        <>
          {localStreamReady && (
            <video ref={attachLocalVideo} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          )}
          {isCameraOff && (
            <Box sx={{ position: "absolute", inset: 0, bgcolor: "grey.900", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 20 }} />
            </Box>
          )}
          <NameBar small>
            {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 12 }} />}
            <Typography variant="caption" sx={{ color: "common.white", fontWeight: 700, fontSize: "0.72rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>You</Typography>
          </NameBar>
        </>
      ) : (
        <>
          <video
            ref={videoRef}
            autoPlay playsInline muted={remoteMuted}
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
          <NameBar small>
            <Typography variant="caption" sx={{ color: "common.white", fontWeight: 700, fontSize: "0.72rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
              {displayName}
            </Typography>
          </NameBar>
          <Box sx={{
            position: "absolute", inset: 0, borderRadius: "inherit",
            border: "2px solid", borderColor: "success.main",
            pointerEvents: "none", zIndex: 2,
            opacity: isActiveSpeaker ? 1 : 0,
            transition: "opacity 150ms ease",
          }} />
        </>
      )}
    </Box>
  );
});

const VideoChat: React.FC<VideoChatProps> = ({
  displayName,
  onEndCall,
  cameraDeviceId,
  micDeviceId,
  noiseCancellation = true,
  voiceEnhancement = true,
  onScreenShareChange,
  role,
  onLobbyStateChange,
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
    upsertParticipantNpub,
  } = useCallTypes();

  // Stable identity, used to key pairwise room-chat MLS lines — separate from the
  // ephemeral PeerJS peerId. May be null until auth resolves; presence messages
  // simply carry npub: null in that case (same trust model as displayName today).
  const npub = useTokenState((state) => state.npub);

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [isCameraLoading, setIsCameraLoading] = useState(true);
  const [localStreamReady, setLocalStreamReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  // Set when PeerJS signaling itself fails (network/server-error/socket-error) —
  // distinct from cameraError, since audio/video devices can be fine while the
  // signaling channel to the other peer is not.
  const [mediaLinkError, setMediaLinkError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Recovery state — shown only when MediaRecovery exhausts all five tiers.
  const [showRecoveryFallback, setShowRecoveryFallback] = useState(false);
  const [recoveryDiag, setRecoveryDiag] = useState<{
    lastErrorName?: string;
    attempted: string[];
    devices: MediaDeviceInfo[];
  }>({ attempted: [], devices: [] });
  // Bumped by recovery retry / device-change to force the effect to re-acquire media.
  const [acquireNonce, setAcquireNonce] = useState(0);
  // Set by RecoveryFallback's "Continue with audio only" — forces video:false in constraints.
  const [audioOnlyMode, setAudioOnlyMode] = useState(false);
  // Set by RecoveryFallback's "Continue without media" — skips acquisition entirely.
  const [noMediaMode, setNoMediaMode] = useState(false);

  // Screen share state
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [spotlightPeerId, setSpotlightPeerId] = useState<string | null>(null);
  const [showSharePreview, setShowSharePreview] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeSpeakers, setActiveSpeakers] = useState<Set<string>>(new Set());
  const [showAudioPrompt, setShowAudioPrompt] = useState(false);
  // Remote video elements start muted so mobile browsers allow autoplay to render
  // the picture at all (they block unmuted autoplay without a prior user gesture).
  // Flipped to false by the "Tap to enable sound" banner below — moving an
  // already-playing element from muted to unmuted does not require a fresh gesture.
  const [remoteAudioMuted, setRemoteAudioMuted] = useState(true);

  // Lobby state — client waits here until lawyer admits/denies.
  const [lobbyState, setLobbyState] = useState<LobbyState>(role === "admin" ? "admitted" : "joining");
  const [knockRequests, setKnockRequests] = useState<{ peerId: string; displayName: string }[]>([]);
  const [isHostAbsent, setIsHostAbsent] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);

  // Ref so WS/PeerJS closures can read current lobby state without stale captures.
  const lobbyStateRef = useRef<LobbyState>(role === "admin" ? "admitted" : "joining");

  useEffect(() => {
    lobbyStateRef.current = lobbyState;
    onLobbyStateChange?.(lobbyState);
  }, [lobbyState, onLobbyStateChange]);

  // Timer + quality
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [connQuality, setConnQuality] = useState<ConnectionQuality>("none");

  // Audio pipeline cleanup
  const rnnoiseCleanupRef = useRef<(() => void) | null>(null);
  const enhanceCleanupRef = useRef<(() => void) | null>(null);

  // Screen share refs
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  // Retains the pristine getUserMedia stream so its hardware tracks can be stopped on unmount.
  // The audio pipeline (RNNoise + voice enhancement) wraps this stream and only the final
  // processed stream ends up in localStreamRef — leaving the raw capture alive (LED stays on).
  const rawStreamRef = useRef<MediaStream | null>(null);
  const cameraPreviewRef = useRef<HTMLVideoElement | null>(null);
  const screenShareAudioActiveRef = useRef(false);
  const spotlightPeerIdRef = useRef<string | null>(null);
  // Holds the MediaStream for each remote peer so it can be re-attached when
  // video elements remount during layout switches (grid ↔ spotlight).
  const streamRegistryRef = useRef<Map<string, MediaStream>>(new Map());
  const spotlightContainerRef = useRef<HTMLDivElement | null>(null);

  // Quality polling
  const qualityTimerRef = useRef<number | null>(null);
  const lastPacketsRef = useRef<{ lost: number; received: number } | null>(null);

  // Signaling / PeerJS state
  const wsReadyRef = useRef(false);
  const openPeerIdRef = useRef<string | null>(null);
  const peerReadyRef = useRef(false);
  const hasSentJoinRef = useRef(false);
  // `npub` itself can't be read directly inside connectPresence's ws.onopen/interval
  // closures — those are bound once when the presence effect (re)runs and never see
  // a later render's updated `npub` (e.g. once the post-reload token refresh resolves
  // and decodes it). Reading through this ref instead means trySendJoin/forceSendJoin
  // always see the current value, however stale the enclosing closure is.
  const npubRef = useRef<string | null>(npub);
  // Same staleness problem as `npubRef` above, for the admin's display name: SessionPage's
  // `loadName()` starts with a synchronous "Admin" fallback and only overwrites it once its
  // async Nostr metadata fetch resolves — but by the time it does, the presence join/knock
  // closures below have already captured whichever value `displayName` was at connect time.
  // Without this ref + the resync effect near it, every other participant permanently sees
  // "Admin" as the sender name instead of the lawyer's real display name.
  const displayNameRef = useRef<string | undefined>(displayName);
  const pendingPeerIdsRef = useRef<Set<string>>(new Set());
  const joinRetryTimerRef = useRef<number | null>(null);
  const speakerAnalysersRef = useRef<Map<string, { analyser: AnalyserNode; ctx: AudioContext; data: Uint8Array<ArrayBuffer> }>>(new Map());
  const silenceCountersRef = useRef<Map<string, number>>(new Map());
  const speakerPollerRef = useRef<number | null>(null);
  const joinRetryCountRef = useRef(0);
  // Client (non-admin) knock retry — mirrors the admin join-retry pattern above.
  const knockRetryTimerRef = useRef<number | null>(null);
  const knockRetryCountRef = useRef(0);
  // "joining" is a transient state; if it never resolves within JOINING_TIMEOUT_MS,
  // flip to "unreachable" so the UI stops silently pretending everything is fine.
  const joiningTimeoutRef = useRef<number | null>(null);
  // Presence-socket reconnect bookkeeping. `intentionalCloseRef` distinguishes a
  // deliberate close (unmount, denied, room-full, session-ended) from a dropped
  // connection that should trigger reconnect-with-backoff.
  const intentionalCloseRef = useRef(false);
  const presenceReconnectTimerRef = useRef<number | null>(null);
  const presenceReconnectAttemptsRef = useRef(0);
  const connectPresenceRef = useRef<(() => void) | null>(null);

  // Keep spotlight ref in sync for use inside ws closure.
  useEffect(() => { spotlightPeerIdRef.current = spotlightPeerId; }, [spotlightPeerId]);

  // Keep npubRef in sync, and re-announce ourselves once npub resolves after
  // the initial join already went out — e.g. right after a page reload, the
  // presence socket typically connects and sends "join" before the token
  // refresh has decoded npub, so the room (and every other participant's
  // roster) is stuck seeing us with no npub until something re-announces it.
  // The backend treats a repeat "join" for an already-registered peerId as an
  // update, not a new participant, and re-broadcasts it to everyone else —
  // see `RegisterSession` in video_conference.rs.
  useEffect(() => {
    const hadNpub = npubRef.current;
    npubRef.current = npub;
    if (!hadNpub && npub && hasSentJoinRef.current) {
      forceSendJoin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [npub]);

  // Same idea for the admin's display name: SessionPage's `loadName()` starts with a
  // synchronous "Admin" fallback, then asynchronously overwrites it once it resolves the
  // real name from Nostr metadata. Unlike npub (starts null, ends with a real value), this
  // starts non-empty and changes value — so the announce condition is "it actually changed",
  // not "it went from falsy to truthy". Without this, every other participant's roster (and
  // therefore their MLS room-chat line's attributed sender name) is stuck on "Admin" forever,
  // since nothing else ever re-sends the corrected name after the initial join/knock.
  useEffect(() => {
    const previous = displayNameRef.current;
    displayNameRef.current = displayName;
    if (previous !== undefined && previous !== displayName && hasSentJoinRef.current) {
      forceSendJoin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayName]);

  // Attach the screen capture stream to localVideoRef after the spotlight element
  // mounts. Setting srcObject synchronously in startScreenShare targets the old
  // grid element — this effect runs after the DOM commits so the ref is correct.
  useEffect(() => {
    if (!isSharingScreen || spotlightPeerId !== localPeerId) return;
    if (!localVideoRef.current || !screenTrackRef.current) return;
    localVideoRef.current.srcObject = new MediaStream([
      screenTrackRef.current,
      ...(localStreamRef.current?.getAudioTracks() ?? []),
    ]);
    localVideoRef.current.play().catch(console.warn);
  }, [isSharingScreen, spotlightPeerId, localPeerId, localVideoRef, localStreamRef]);

  // Attach the saved camera stream to the preview bubble after it mounts.
  // Ported from Admin/VideoConference.tsx lines 215-222.
  useEffect(() => {
    if (!isSharingScreen || !showSharePreview) return;
    if (!cameraPreviewRef.current || !cameraStreamRef.current) return;
    cameraPreviewRef.current.srcObject = cameraStreamRef.current;
    cameraPreviewRef.current.muted = true;
    cameraPreviewRef.current.play().catch(console.warn);
  }, [isSharingScreen, showSharePreview]);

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

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!spotlightContainerRef.current) return;
    if (!document.fullscreenElement) {
      spotlightContainerRef.current.requestFullscreen().catch(console.warn);
    } else {
      document.exitFullscreen().catch(console.warn);
    }
  };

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
        const pc: RTCPeerConnection | undefined = conn.peerConnection;
        if (!pc) return;
        pc.getSenders().find((s) => s.track?.kind === "video")?.replaceTrack(track).catch(console.warn);
      });
    });
  };

  const replaceAudioTrackInPeers = (track: MediaStreamTrack | null) => {
    Object.values(peerRef.current?.connections ?? {}).forEach((conns) => {
      (conns as any[]).forEach((conn) => {
        const pc: RTCPeerConnection | undefined = conn.peerConnection;
        if (!pc) return;
        pc.getSenders().find((s) => s.track?.kind === "audio")?.replaceTrack(track).catch(console.warn);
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

  const admitPeer = (peerId: string) => {
    socketRef.current?.send(JSON.stringify({ type: "admit", room, to: peerId }));
    setKnockRequests((prev) => prev.filter((r) => r.peerId !== peerId));
  };

  const denyPeer = (peerId: string) => {
    socketRef.current?.send(JSON.stringify({ type: "deny", room, to: peerId }));
    setKnockRequests((prev) => prev.filter((r) => r.peerId !== peerId));
  };

  // Two-tone doorbell synthesized via Web Audio — no external file needed.
  const playKnockSound = () => {
    try {
      const ctx = new AudioContext();
      const tone = (freq: number, start: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.25, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.start(start);
        osc.stop(start + dur);
      };
      tone(784, ctx.currentTime, 0.35);        // G5
      tone(523.25, ctx.currentTime + 0.28, 0.5); // C5
    } catch {
      // AudioContext blocked in some environments — silently skip.
    }
  };

  // Play sound whenever a new knock request arrives.
  const knockCountRef = useRef(0);
  useEffect(() => {
    if (role !== "admin") return;
    if (knockRequests.length > knockCountRef.current) playKnockSound();
    knockCountRef.current = knockRequests.length;
  }, [knockRequests.length, role]);

  const callPeerIfReady = (peerId: string, stream: MediaStream) => {    if (!peerRef.current || !peerReadyRef.current) { pendingPeerIdsRef.current.add(peerId); return; }
    if (Object.keys(peerRef.current.connections || {}).includes(peerId)) return;

    const callStream = screenTrackRef.current
      ? new MediaStream([screenTrackRef.current, ...stream.getAudioTracks()])
      : stream;
    const call = peerRef.current.call(peerId, callStream);
    call.on("stream", (remoteStream: MediaStream) => {
      attachStream(peerId, remoteStream);
    });
    call.on("error", (err: Error) => console.error("🛑 outgoing call err", err));
    call.on("close", () => {
      setRemotePeerIds((ids) => ids.filter((id) => id !== peerId));
      setPeers((prev) => { const next = { ...prev }; delete next[peerId]; return next; });
      removeParticipant(peerId);
      pendingPeerIdsRef.current.delete(peerId);
    });
    setPeers((prev) => ({ ...prev, [peerId]: call }));
    setRemotePeerIds((ids) => Array.from(new Set([...ids, peerId])));
  };

  const trySendJoin = () => {
    // Clients must be admitted before registering with the server.
    if (role !== "admin" && lobbyStateRef.current !== "admitted") return;
    if (hasSentJoinRef.current || !room || !openPeerIdRef.current || !wsReadyRef.current) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "join", room, peerId: openPeerIdRef.current, displayName: displayNameRef.current || "Participant", role: role || undefined, npub: npubRef.current }));
    hasSentJoinRef.current = true;
  };

  const forceSendJoin = () => {
    if (!room || !openPeerIdRef.current || !wsReadyRef.current) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "join", room, peerId: openPeerIdRef.current, displayName: displayNameRef.current || "Participant", role: role || undefined, npub: npubRef.current }));
  };

  const trySendKnock = () => {
    if (!room || !openPeerIdRef.current) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "knock", room, peerId: openPeerIdRef.current, displayName: displayNameRef.current || "Participant", npub: npubRef.current }));
  };

  // Stop retrying the client (non-admin) knock — called as soon as lobbyState
  // leaves "joining" via any server response.
  const clearKnockRetry = () => {
    if (knockRetryTimerRef.current) { window.clearInterval(knockRetryTimerRef.current); knockRetryTimerRef.current = null; }
    knockRetryCountRef.current = 0;
  };

  const clearJoiningTimeout = () => {
    if (joiningTimeoutRef.current) { window.clearTimeout(joiningTimeoutRef.current); joiningTimeoutRef.current = null; }
  };

  useEffect(() => {
    console.log("[rejoin] VideoConference mount, room=", room, "role=", role, "url=", window.location.href);
    stopAllLocalMediaTracks();
    clearParticipants();
    intentionalCloseRef.current = false;
    presenceReconnectAttemptsRef.current = 0;

    // Non-admins start in "joining" with no server response yet. If nothing arrives
    // within a reasonable window (dead presence socket, unreachable backend), stop
    // pretending the join succeeded and tell the user.
    if (role !== "admin") {
      clearJoiningTimeout();
      joiningTimeoutRef.current = window.setTimeout(() => {
        if (lobbyStateRef.current === "joining") setLobbyState("unreachable");
      }, 10000);
    }

    const handlePresenceMessage = (ev: MessageEvent) => {
      let msg: PresenceMessage;
      try {
        msg = JSON.parse(ev.data);
      } catch (err) {
        console.error("🛑 malformed presence message", err, ev.data);
        return;
      }
      const { type, from } = msg;
      const ws = socketRef.current;

      if (type === "knock-accepted") {
        clearKnockRetry();
        clearJoiningTimeout();
        setLobbyState("waiting");
        return;
      }

      if (type === "admitted") {
        clearKnockRetry();
        clearJoiningTimeout();
        lobbyStateRef.current = "admitted";
        setLobbyState("admitted");
        trySendJoin();
        return;
      }

      if (type === "denied") {
        clearKnockRetry();
        clearJoiningTimeout();
        setLobbyState("denied");
        intentionalCloseRef.current = true;
        ws?.close();
        return;
      }

      if (type === "knock" && role === "admin" && from) {
        setKnockRequests((prev) => {
          if (prev.some((r) => r.peerId === from)) return prev;
          // Replace any existing entry with the same display name (handles client refresh —
          // new peerId, same person) so the lawyer never sees two rows for one person.
          const name = msg.displayName || "Participant";
          const deduped = prev.filter((r) => r.displayName !== name);
          return [...deduped, { peerId: from, displayName: name }];
        });
        return;
      }

      if (type === "knock-cancelled" && role === "admin" && from) {
        setKnockRequests((prev) => prev.filter((r) => r.peerId !== from));
        return;
      }

      if (type === "room-full") {
        clearKnockRetry();
        clearJoiningTimeout();
        setLobbyState("full");
        intentionalCloseRef.current = true;
        ws?.close();
        return;
      }

      if (type === "room-participants") {
        const snapshot = msg.participants || {};
        const npubSnapshot = msg.participantNpubs || {};
        clearParticipants();
        Object.entries(snapshot).forEach(([peerId, name]) => {
          upsertParticipant(peerId, name || "Participant");
          upsertParticipantNpub(peerId, npubSnapshot[peerId] ?? null);
        });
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

      if (type === "host-left") {
        setIsHostAbsent(true);
        return;
      }

      if (type === "host-joined") {
        setIsHostAbsent(false);
        return;
      }

      if (type === "session-ended") {
        setSessionEnded(true);
        setTimeout(() => onEndCall(), 4000);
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
        streamRegistryRef.current.delete(from);
        removeSpeakerAnalyser(from);
        return;
      }

      if (type !== "new-user" || !from || from === openPeerIdRef.current) return;

      upsertParticipant(from, msg.displayName || "Participant");
      upsertParticipantNpub(from, msg.npub ?? null);
      showAlert(`${msg.displayName || "Participant"} joined the session`, "info");
      setRemotePeerIds((ids) => Array.from(new Set([...ids, from])));

      if (joinRetryTimerRef.current) { window.clearInterval(joinRetryTimerRef.current); joinRetryTimerRef.current = null; }

      const stream = localStreamRef.current;
      if (!stream || !peerReadyRef.current) { pendingPeerIdsRef.current.add(from); return; }
      callPeerIfReady(from, stream);

      if (screenTrackRef.current) {
        socketRef.current?.send(JSON.stringify({
          type: "screen-share-start",
          room,
          from: openPeerIdRef.current,
          displayName,
        }));
      }
    };

    const MAX_PRESENCE_RECONNECT_ATTEMPTS = 5;

    const scheduleReconnect = () => {
      if (intentionalCloseRef.current) return;
      if (presenceReconnectAttemptsRef.current >= MAX_PRESENCE_RECONNECT_ATTEMPTS) {
        if (lobbyStateRef.current === "joining") setLobbyState("unreachable");
        return;
      }
      const attempt = presenceReconnectAttemptsRef.current;
      presenceReconnectAttemptsRef.current += 1;
      const delayMs = Math.min(1000 * 2 ** attempt, 8000);
      if (presenceReconnectTimerRef.current) window.clearTimeout(presenceReconnectTimerRef.current);
      presenceReconnectTimerRef.current = window.setTimeout(() => {
        connectPresence();
      }, delayMs);
    };

    // Opens (or re-opens, after a drop) the presence WebSocket. Reused on
    // reconnect so a mobile page-suspend / network flip recovers automatically
    // instead of leaving the client in a silent, un-knocked "joining" limbo.
    function connectPresence() {
      const ws = new WebSocket(`${PRESENCE_WS_URL}/ws/${room}`);
      socketRef.current = ws;

      ws.onopen = () => {
        wsReadyRef.current = true;
        presenceReconnectAttemptsRef.current = 0;
        if (role === "admin") {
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
        } else if (lobbyStateRef.current === "admitted") {
          // Reconnecting after having already been admitted (e.g. socket dropped
          // mid-session) — the actor lost our registration, so re-join.
          hasSentJoinRef.current = false;
          trySendJoin();
        } else {
          trySendKnock();
          clearKnockRetry();
          knockRetryTimerRef.current = window.setInterval(() => {
            if (lobbyStateRef.current !== "joining" || knockRetryCountRef.current >= 5) {
              clearKnockRetry();
              return;
            }
            knockRetryCountRef.current += 1;
            trySendKnock();
          }, 1500);
          // Stay in "joining" — lobbyState transitions only on server response:
          // "knock-accepted" → "waiting", "room-full" → "full", "admitted" → "admitted".
          // This prevents a "Waiting for admission" flash when the server is about to
          // send "room-full" (6th user / full room scenario).
        }
      };
      ws.onerror = (e) => console.error("🛑 WS error", e);
      ws.onclose = () => {
        wsReadyRef.current = false;
        if (!intentionalCloseRef.current) scheduleReconnect();
      };
      ws.onmessage = handlePresenceMessage;
    }
    connectPresenceRef.current = connectPresence;
    connectPresence();

    // Reconnect promptly when the tab/page comes back from the background —
    // mobile browsers can silently drop the socket during suspension without
    // ever firing `onclose` until the next foreground tick.
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      const current = socketRef.current;
      if (!current || current.readyState === WebSocket.CLOSED || current.readyState === WebSocket.CLOSING) {
        connectPresenceRef.current?.();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const myPeerId = uuidv4();
    setLocalPeerId(myPeerId);
    openPeerIdRef.current = myPeerId;
    upsertParticipant(myPeerId, displayName || "Participant");
    upsertParticipantNpub(myPeerId, npub);

    const peer = new Peer(myPeerId, { ...PEER_CONFIG, debug: 0 });
    peerRef.current = peer;

    peer.on("open", (id) => {
      if (id !== myPeerId) console.warn("⚠️ PeerJS id mismatch", { expected: myPeerId, actual: id });
      peerReadyRef.current = true;
      setMediaLinkError(null);
      trySendJoin();
      const readyStream = localStreamRef.current;
      if (readyStream) {
        pendingPeerIdsRef.current.forEach((peerId) => callPeerIfReady(peerId, readyStream));
        pendingPeerIdsRef.current.clear();
      }
    });

    // Without this handler, a failed/blocked PeerJS signaling connection (the
    // common mobile case — cert not trusted, TURN blocked, network flip) is
    // silently swallowed by eventemitter3: peerReadyRef never becomes true,
    // callPeerIfReady parks every peer in pendingPeerIdsRef forever, and the
    // roster shows both participants while video shows neither, with no error
    // anywhere.
    peer.on("error", (err: Error & { type?: string }) => {
      console.error("🛑 PeerJS error", err);
      if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") {
        peerReadyRef.current = false;
        setMediaLinkError("Video connection unavailable — you may not see or be seen by other participants.");
      }
    });
    peer.on("disconnected", () => {
      peerReadyRef.current = false;
      // PeerJS's own signaling reconnect — distinct from our presence-socket
      // reconnect above. Safe to call even if peer.destroy() is about to run
      // during unmount; PeerJS no-ops reconnect() on a destroyed peer.
      peer.reconnect();
    });
    peer.on("close", () => { peerReadyRef.current = false; });

    peer.on("call", (call) => {
      const cleanupCall = () => {
        setRemotePeerIds((ids) => ids.filter((id) => id !== call.peer));
        setPeers((prev) => { const next = { ...prev }; delete next[call.peer]; return next; });
        removeParticipant(call.peer);
        pendingPeerIdsRef.current.delete(call.peer);
      };
      call.on("close", cleanupCall);
      call.on("error", (err) => console.error("🛑 incoming call err", err));

      let waitAttempts = 0;
      const waitForLocalStream = () => {
        if (localStreamRef?.current) {
          call.answer(
            screenTrackRef.current
              ? new MediaStream([screenTrackRef.current, ...(localStreamRef.current?.getAudioTracks() ?? [])])
              : localStreamRef.current
          );
          call.on("stream", (remoteStream: MediaStream) => { attachStream(call.peer, remoteStream); });
          setPeers((prev) => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds((ids) => Array.from(new Set([...ids, call.peer])));
        } else if (waitAttempts < 30) {
          waitAttempts++;
          setTimeout(waitForLocalStream, 200);
        } else {
          // Camera unavailable — answer without local stream so we can still receive remote video.
          call.answer(screenTrackRef.current ? new MediaStream([screenTrackRef.current]) : new MediaStream());
          call.on("stream", (remoteStream: MediaStream) => { attachStream(call.peer, remoteStream); });
          setPeers((prev) => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds((ids) => Array.from(new Set([...ids, call.peer])));
        }
      };
      waitForLocalStream();
    });

    // No-media mode: user opted out of camera+mic via RecoveryFallback. Skip acquisition.
    if (noMediaMode) {
      setIsCameraLoading(false);
      setIsCameraOff(true);
      setIsMuted(true);
    } else if (!navigator.mediaDevices?.getUserMedia) {
      setIsCameraLoading(false);
      setCameraError("Camera/microphone access requires HTTPS or a local network connection.");
    } else {
      const videoConstraint = audioOnlyMode
        ? false
        : cameraDeviceId ? { deviceId: { ideal: cameraDeviceId } } : true;
      const audioConstraint: MediaTrackConstraints = {
        ...(micDeviceId ? { deviceId: { ideal: micDeviceId } } : {}),
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression: !noiseCancellation,
      };

      acquireWithRecovery({
        constraints: { video: videoConstraint, audio: audioConstraint },
        closeAudioContexts: () => {
          rnnoiseCleanupRef.current?.(); rnnoiseCleanupRef.current = null;
          enhanceCleanupRef.current?.(); enhanceCleanupRef.current = null;
        },
        buildSnapshot: (): RecoverySnapshot => ({
          version: 1,
          timestamp: Date.now(),
          room: room ?? "",
          displayName,
          role: new URLSearchParams(window.location.search).get("role"),
          deviceSelections: { cameraId: cameraDeviceId ?? "", micId: micDeviceId ?? "" },
          preferences: { noiseCancel: noiseCancellation, voiceEnhance: voiceEnhancement },
        }),
      })
        .then(async (rawStream) => {
          rawStreamRef.current = rawStream;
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
          setLocalStreamReady(true);
          attachSpeakerAnalyser("__local__", stream);

          if (localVideoRef.current && stream.getVideoTracks().length > 0) {
            localVideoRef.current.srcObject = stream;
            localVideoRef.current.muted = true;
            localVideoRef.current.play().catch(console.warn);
          }
          if (audioOnlyMode) setIsCameraOff(true);

          setIsCameraLoading(false);
          setShowRecoveryFallback(false);
          pendingPeerIdsRef.current.forEach((peerId) => callPeerIfReady(peerId, stream));
          pendingPeerIdsRef.current.clear();
        })
        .catch(async (err) => {
          console.warn("[media] acquire failed, name=", err?.name, err);
          console.error("🛑 acquireWithRecovery failed:", err);
          setIsCameraLoading(false);
          // Local media is unavailable, but peers that already knocked/joined and are
          // parked in pendingPeerIdsRef must not be silently dropped — connect to them
          // with an empty stream so the user can still *receive* remote video, mirroring
          // the no-local-stream branch of the incoming-call handler above.
          const emptyStream = new MediaStream();
          pendingPeerIdsRef.current.forEach((peerId) => callPeerIfReady(peerId, emptyStream));
          pendingPeerIdsRef.current.clear();
          if (err instanceof MediaUnrecoverableError) {
            const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
            setRecoveryDiag({
              lastErrorName: err.lastError?.name,
              attempted: err.attempted,
              devices,
            });
            setShowRecoveryFallback(true);
            return;
          }
          const name = err instanceof Error ? err.name : "";
          setCameraError(
            name === "NotAllowedError"
              ? "Camera/mic access denied. Click the camera icon in your browser's address bar and allow access."
              : name === "OverconstrainedError"
              ? "Selected device is no longer available. Reopen device settings to refresh."
              : "Could not access camera or microphone. Check your browser permissions.",
          );
        });
    }

    return () => {
      console.log("[rejoin] VideoConference unmount, url=", window.location.href);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      connectPresenceRef.current = null;
      intentionalCloseRef.current = true;
      screenTrackRef.current?.stop(); screenTrackRef.current = null;
      cameraStreamRef.current = null;
      enhanceCleanupRef.current?.(); enhanceCleanupRef.current = null;
      rnnoiseCleanupRef.current?.(); rnnoiseCleanupRef.current = null;
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
      rawStreamRef.current = null;
      stopAllLocalMediaTracks();
      if (peerRef?.current) { peerRef.current.destroy(); peerRef.current = null; }
      if (socketRef?.current) { socketRef.current.close(); socketRef.current = null; }
      if (joinRetryTimerRef.current) { window.clearInterval(joinRetryTimerRef.current); joinRetryTimerRef.current = null; }
      joinRetryCountRef.current = 0;
      clearKnockRetry();
      clearJoiningTimeout();
      if (presenceReconnectTimerRef.current) { window.clearTimeout(presenceReconnectTimerRef.current); presenceReconnectTimerRef.current = null; }
      presenceReconnectAttemptsRef.current = 0;
      if (openPeerIdRef.current) removeParticipant(openPeerIdRef.current);
      wsReadyRef.current = false; peerReadyRef.current = false;
      openPeerIdRef.current = null; hasSentJoinRef.current = false;
      pendingPeerIdsRef.current.clear();
    };
    // acquireNonce/audioOnlyMode/noMediaMode are bumped by recovery handlers below to retrigger the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, acquireNonce, audioOnlyMode, noMediaMode]);

  // RecoveryFallback handlers — trigger a fresh acquisition cycle.
  const handleRecoveryRetry = () => {
    setShowRecoveryFallback(false);
    setCameraError(null);
    setIsCameraLoading(true);
    setAcquireNonce((n) => n + 1);
  };
  const handleRecoveryAudioOnly = () => {
    setShowRecoveryFallback(false);
    setCameraError(null);
    setIsCameraLoading(true);
    setAudioOnlyMode(true);
    setNoMediaMode(false);
    setAcquireNonce((n) => n + 1);
  };
  const handleRecoveryNoMedia = () => {
    setShowRecoveryFallback(false);
    setCameraError(null);
    setIsCameraLoading(true);
    setNoMediaMode(true);
    setAudioOnlyMode(false);
    setAcquireNonce((n) => n + 1);
  };

  const attachSpeakerAnalyser = (peerId: string, stream: MediaStream) => {
    const existing = speakerAnalysersRef.current.get(peerId);
    if (existing) { try { existing.ctx.close(); } catch {} speakerAnalysersRef.current.delete(peerId); }
    if (!stream.getAudioTracks().some(t => t.readyState === "live")) return;
    try {
      const ctx = new AudioContext();
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);
      speakerAnalysersRef.current.set(peerId, { analyser, ctx, data: new Uint8Array(new ArrayBuffer(analyser.fftSize)) });
    } catch { /* non-fatal — some environments block AudioContext */ }
  };

  const removeSpeakerAnalyser = (peerId: string) => {
    const entry = speakerAnalysersRef.current.get(peerId);
    if (entry) { try { entry.ctx.close(); } catch {} speakerAnalysersRef.current.delete(peerId); }
    silenceCountersRef.current.delete(peerId);
    setActiveSpeakers(prev => { if (!prev.has(peerId)) return prev; const next = new Set(prev); next.delete(peerId); return next; });
  };

  const attachLocalVideo = useCallback((el: HTMLVideoElement | null) => {
    (localVideoRef as React.MutableRefObject<HTMLVideoElement | null>).current = el;
    if (!el || !localStreamRef.current) return;
    el.srcObject = localStreamRef.current;
    el.muted = true;
    el.play().catch(console.warn);
  }, [localVideoRef, localStreamRef]);

  useEffect(() => {
    const THRESHOLD = 0.012;
    const SILENCE_FRAMES = 12; // ~1.2 s at 100 ms poll before clearing indicator

    speakerPollerRef.current = window.setInterval(() => {
      const speaking = new Set<string>();
      for (const [peerId, { analyser, data }] of speakerAnalysersRef.current) {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
        if (Math.sqrt(sum / data.length) > THRESHOLD) speaking.add(peerId);
      }

      setActiveSpeakers(prev => {
        let changed = false;
        const next = new Set(prev);
        for (const id of speaking) {
          if (!next.has(id)) { next.add(id); changed = true; }
          silenceCountersRef.current.delete(id);
        }
        for (const id of prev) {
          if (!speaking.has(id)) {
            const count = (silenceCountersRef.current.get(id) ?? 0) + 1;
            silenceCountersRef.current.set(id, count);
            if (count >= SILENCE_FRAMES) { next.delete(id); silenceCountersRef.current.delete(id); changed = true; }
          }
        }
        return changed ? next : prev;
      });
    }, 100);

    return () => {
      if (speakerPollerRef.current) window.clearInterval(speakerPollerRef.current);
      for (const { ctx } of speakerAnalysersRef.current.values()) { try { ctx.close(); } catch {} }
      speakerAnalysersRef.current.clear();
    };
  }, []);

  const attachStream = (peerId: string, stream: MediaStream) => {
    streamRegistryRef.current.set(peerId, stream);
    const tryAttach = () => {
      const videoEl = videoRefs.current?.[peerId];
      if (videoEl) {
        videoEl.srcObject = stream;
        videoEl.play().catch(console.warn);
        attachSpeakerAnalyser(peerId, stream);
      } else { setTimeout(tryAttach, 200); }
    };
    tryAttach();
  };

  // Ref callback for all remote video elements. On mount, immediately re-attaches
  // the stream from the registry so elements that remount (grid ↔ spotlight layout
  // switch) are never left without a srcObject.
  const attachVideoRef = useCallback((peerId: string, el: HTMLVideoElement | null) => {
    videoRefs.current = videoRefs.current || {};
    videoRefs.current[peerId] = el;
    if (el) {
      const stream = streamRegistryRef.current.get(peerId);
      if (stream) {
        el.srcObject = stream;
        el.play().catch(console.warn);
      }
    }
  }, []);

  const spotlightVideoRef = useCallback(
    (el: HTMLVideoElement | null) => { if (spotlightPeerId) attachVideoRef(spotlightPeerId, el); },
    [spotlightPeerId, attachVideoRef],
  );

  const participantList = Object.entries(participants);
  const isLocalSpotlighted = spotlightPeerId === localPeerId;

  const qualityColor: Record<ConnectionQuality, string> = { good: "success.main", fair: "warning.main", poor: "error.main", none: "text.disabled" };
  const qualityLabel: Record<ConnectionQuality, string> = { good: "Connection: Good", fair: "Connection: Fair", poor: "Connection: Poor", none: "No remote peers" };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>

      {/* ── Session ended overlay — shown to all when lawyer officially ends session ── */}
      {sessionEnded && (
        <Box sx={{
          position: "fixed", inset: 0, zIndex: 2000,
          bgcolor: "rgba(0,0,0,0.88)",
          display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
          gap: 2,
        }}>
          <GavelIcon sx={{ fontSize: 56, color: "warning.light" }} />
          <Typography variant="h5" sx={{ color: "common.white", fontWeight: 700, textAlign: "center" }}>
            This session has been officially ended.
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <CircularProgress size={18} sx={{ color: "grey.400" }} />
            <Typography variant="body2" sx={{ color: "grey.400" }}>Returning you now...</Typography>
          </Box>
        </Box>
      )}

      {/* ── Main session UI — only shown when admitted ─────────── */}
      {(lobbyState === "admitted" || lobbyState === "joining") && (        <>
      {cameraError && !showRecoveryFallback && <Alert severity="error" sx={{ mb: 1 }}>{cameraError}</Alert>}
      {mediaLinkError && <Alert severity="warning" sx={{ mb: 1 }} onClose={() => setMediaLinkError(null)}>{mediaLinkError}</Alert>}

      {/* ── Remote audio unmute prompt — mobile browsers block unmuted autoplay,
           so remote tiles attach muted and this single tap unmutes them all ── */}
      {remoteAudioMuted && remotePeerIds.length > 0 && (
        <Alert
          severity="info"
          sx={{ mb: 1, cursor: "pointer" }}
          onClick={() => setRemoteAudioMuted(false)}
          action={<Button color="inherit" size="small" onClick={() => setRemoteAudioMuted(false)}>Enable sound</Button>}
        >
          Tap to enable sound for other participants
        </Alert>
      )}
      {showRecoveryFallback && (
        <RecoveryFallback
          lastErrorName={recoveryDiag.lastErrorName}
          attempted={recoveryDiag.attempted}
          devices={recoveryDiag.devices}
          onRetry={handleRecoveryRetry}
          onAudioOnly={handleRecoveryAudioOnly}
          onNoMedia={handleRecoveryNoMedia}
        />
      )}

      {/* ── Host absent banner — shown to clients only ─────────── */}
      {isHostAbsent && role !== "admin" && (
        <Box sx={{
          display: "flex", alignItems: "center", gap: 1.5,
          px: 2, py: 1.25,
          bgcolor: "warning.main", borderRadius: 1.5,
          animation: "pulse-border 1.8s ease-in-out infinite",
          "@keyframes pulse-border": {
            "0%, 100%": { boxShadow: "0 0 0 0 rgba(237,108,2,0.4)" },
            "50%": { boxShadow: "0 0 0 6px rgba(237,108,2,0)" },
          },
        }}>
          <MeetingRoomIcon sx={{ color: "warning.contrastText", flexShrink: 0 }} />
          <Typography variant="body2" sx={{ color: "warning.contrastText", fontWeight: 600 }}>
            Your lawyer has temporarily stepped out. Please remain — they will reconnect shortly.
          </Typography>
        </Box>
      )}

      {/* ── Video area ─────────────────────────────────────────── */}
      {spotlightPeerId ? (
        // SPOTLIGHT MODE
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
          {/* Main spotlight tile */}
          <Box ref={spotlightContainerRef} sx={{
            position: "relative", width: "100%", aspectRatio: "16/9",
            bgcolor: "grey.900", borderRadius: 2, overflow: "hidden",
            transition: "all 240ms ease",
          }}>
            <Tooltip title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}>
              <IconButton
                size="small"
                onClick={toggleFullscreen}
                sx={{
                  position: "absolute", top: "8px", right: "8px", zIndex: 3,
                  bgcolor: "rgba(0,0,0,0.45)", color: "common.white",
                  "&:hover": { bgcolor: "rgba(0,0,0,0.7)" },
                }}
              >
                {isFullscreen ? <FullscreenExitIcon fontSize="small" /> : <FullscreenIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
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
                  <Typography variant="body2" sx={{ color: "common.white", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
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
                    ref={spotlightVideoRef}
                    autoPlay playsInline muted={remoteAudioMuted}
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                  />
                )}
                <NameBar>
                  <Typography variant="body2" sx={{ color: "common.white", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
                    {participants[spotlightPeerId] || "Participant"}'s screen
                  </Typography>
                </NameBar>
              </>
            )}
          </Box>

          {/* Thumbnail strip */}
          <Box sx={{ display: "flex", gap: 1, overflowX: "auto", pb: 0.5 }}>
            {/* Local thumbnail — only when someone else is spotlighted */}
            {!isLocalSpotlighted && (
              <ThumbnailTile
                id={localPeerId} isLocal
                localStreamReady={localStreamReady}
                attachLocalVideo={attachLocalVideo}
                isCameraOff={isCameraOff}
                isMuted={isMuted}
              />
            )}

            {/* Remote thumbnails — all except the spotlighted one */}
            {remotePeerIds
              .filter((id) => id !== spotlightPeerId)
              .map((id) => (
                <ThumbnailTile
                  key={id} id={id}
                  attachVideoRef={attachVideoRef}
                  displayName={participants[id] || "Participant"}
                  isActiveSpeaker={activeSpeakers.has(id)}
                  remoteMuted={remoteAudioMuted}
                />
              ))}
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
            {localStreamReady && (
              <video ref={attachLocalVideo} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            )}
            {isCameraOff && (
              <Box sx={{ position: "absolute", inset: 0, bgcolor: "grey.900", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 32 }} />
              </Box>
            )}
            <NameBar>
              {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 14 }} />}
              <Typography variant="body2" sx={{ color: "common.white", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
                You · {displayName}
              </Typography>
            </NameBar>
            <Box sx={{
              position: "absolute", inset: 0, borderRadius: "inherit",
              border: "2.5px solid", borderColor: "success.main",
              pointerEvents: "none", zIndex: 2,
              opacity: activeSpeakers.has("__local__") ? 1 : 0,
              transition: "opacity 150ms ease",
            }} />
          </Box>

          {/* Remote tiles */}
          {remotePeerIds.map((peerId) => (
            <RemoteGridTile
              key={peerId}
              peerId={peerId}
              attachVideoRef={attachVideoRef}
              displayName={participants[peerId] || "Participant"}
              isActiveSpeaker={activeSpeakers.has(peerId)}
              remoteMuted={remoteAudioMuted}
            />
          ))}
        </Box>
      )}

      {/* ── Controls bar ───────────────────────────────────────── */}
      <Box sx={{
        display: "flex", alignItems: "center", flexWrap: { xs: "wrap", sm: "nowrap" }, gap: 1,
        bgcolor: "background.paper", borderRadius: 2, py: { xs: 1.5, sm: 1 }, px: { xs: 2, sm: 1.5 },
        boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
      }}>
        <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600, mr: { xs: 0, sm: "auto" }, fontVariantNumeric: "tabular-nums", minWidth: "3ch" }}>
          {formatElapsed(elapsedSeconds)}
        </Typography>

        {/* Icon buttons + quality dot — flex:1 on mobile spreads them evenly (Fitts's Law) */}
        <Box sx={{ display: "flex", gap: 1, alignItems: "center", flex: { xs: 1, sm: 0 }, justifyContent: { xs: "space-around", sm: "flex-start" } }}>
          <Tooltip title={isMuted ? "Unmute" : "Mute"}>
            <IconButton onClick={toggleMute} size="medium" sx={{ color: isMuted ? "error.main" : "text.primary", bgcolor: isMuted ? "error.light" : "grey.100", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isMuted ? "error.light" : "grey.200" } }}>
              {isMuted ? <MicOffIcon /> : <MicIcon />}
            </IconButton>
          </Tooltip>

          <Tooltip title={isCameraOff ? "Turn camera on" : "Turn camera off"}>
            <IconButton onClick={toggleCamera} size="medium" sx={{ color: isCameraOff ? "error.main" : "text.primary", bgcolor: isCameraOff ? "error.light" : "grey.100", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isCameraOff ? "error.light" : "grey.200" } }}>
              {isCameraOff ? <VideocamOffIcon /> : <VideocamIcon />}
            </IconButton>
          </Tooltip>

          <Tooltip title={isSharingScreen ? "Stop sharing" : "Share screen"}>
            <IconButton
              onClick={isSharingScreen ? stopScreenShare : () => setShowAudioPrompt(true)}
              size="medium"
              sx={{ color: isSharingScreen ? "primary.main" : "text.primary", bgcolor: isSharingScreen ? "primary.light" : "grey.100", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isSharingScreen ? "primary.light" : "grey.200" } }}
            >
              {isSharingScreen ? <StopScreenShareIcon /> : <ScreenShareIcon />}
            </IconButton>
          </Tooltip>

          <Tooltip title="Device settings">
            <IconButton onClick={() => setShowSettings(true)} size="medium" sx={{ color: "text.primary", bgcolor: "grey.100", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: "grey.200" } }}>
              <SettingsIcon />
            </IconButton>
          </Tooltip>

          {remotePeerIds.length > 0 && (
            <Tooltip title={qualityLabel[connQuality]}>
              <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: qualityColor[connQuality], flexShrink: 0 }} />
            </Tooltip>
          )}
        </Box>

        <Button
          variant="contained" color="error" size="large" startIcon={<CallEndIcon />}
          onClick={async () => {
            const confirmed = await showConfirm("Leave call?", "This will disconnect you from the session.", "Leave Call", "Cancel");
            if (confirmed) onEndCall();
          }}
          sx={{ width: { xs: "100%", sm: "auto" }, mt: { xs: 0.5, sm: 0 }, ml: { xs: 0, sm: 1 } }}
        >
          Leave Call
        </Button>

        {role === "admin" && (
          <Button
            variant="outlined" color="error" size="large" startIcon={<GavelIcon />}
            onClick={async () => {
              const confirmed = await showConfirm(
                "End session for all?",
                "This will immediately end the session for every participant. This cannot be undone.",
                "End Session",
                "Cancel",
              );
              if (confirmed) {
                socketRef.current?.send(JSON.stringify({ type: "end-session", room, peerId: localPeerId }));
                onEndCall();
              }
            }}
            sx={{ width: { xs: "100%", sm: "auto" }, mt: { xs: 0.5, sm: 0 }, ml: { xs: 0, sm: 0.5 } }}
          >
            End Session
          </Button>
        )}
      </Box>

      {/* ── Participant roster ─────────────────────────────────── */}
      {participantList.length > 0 && (
        <Box sx={{
          display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1,
          px: { xs: 2, sm: 0.5 },
          py: { xs: 1.5, sm: 0 },
          bgcolor: { xs: "background.paper", sm: "transparent" },
          borderRadius: { xs: 2, sm: 0 },
          boxShadow: { xs: "0 2px 12px rgba(0,0,0,0.06)", sm: "none" },
          mb: { xs: 9, sm: 0 },
        }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
            In this session ({participantList.length})
          </Typography>
          {role === "admin" && participantList.length >= 5 && (
            <Chip
              label="Room Full"
              size="small"
              color="warning"
              sx={{ fontWeight: 700, fontSize: "0.65rem" }}
            />
          )}
          {participantList.map(([peerId, name]) => (
            <Box key={peerId} sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <Avatar sx={{ width: { xs: 32, sm: 24 }, height: { xs: 32, sm: 24 }, fontSize: { xs: "0.75rem", sm: "0.65rem" }, fontWeight: 700, bgcolor: peerId === localPeerId ? "primary.main" : "grey.400" }}>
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
        </>
      )}

      {/* ── Knock notifications (lawyer only) ──────────────────── */}
      {knockRequests.length > 0 && participantList.length < 5 && (
        <Box className="knock-panel" sx={{
          position: "fixed", top: 2.5, right: 2.5, zIndex: 2100,
          maxWidth: 360, width: "100%",
          display: "flex", flexDirection: "column", gap: 1.5,
          animation: "knock-slide-in 0.35s cubic-bezier(0.34,1.56,0.64,1)",
          "@keyframes knock-slide-in": {
            from: { opacity: 0, transform: "translateX(110%)" },
            to:   { opacity: 1, transform: "translateX(0)" },
          },
          "@media (prefers-reduced-motion: reduce)": { animation: "none" },
        }}>
          {/* Section label — caption uppercase pattern per DESIGN.md */}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 0.5 }}>
            <MeetingRoomIcon fontSize="small" sx={{ color: "warning.main" }} />
            <Typography variant="caption" sx={{
              fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, color: "text.secondary", flex: 1,
            }}>
              Waiting to join
            </Typography>
            <Typography variant="caption" sx={{
              fontWeight: 700, color: "warning.main",
            }}>
              {knockRequests.length}
            </Typography>
          </Box>

          {knockRequests.map((req) => (
            <Box key={req.peerId} sx={{
              bgcolor: "background.paper",
              borderRadius: 2,
              p: 2,
              // Left-border accent signals active/attention state — DESIGN.md pattern.
              borderLeft: "4px solid",
              borderLeftColor: "warning.main",
              // Ambient lift + pulsing depth change signals live request (Von Restorff).
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              animation: "knock-pulse 1.8s ease-in-out infinite",
              "@keyframes knock-pulse": {
                "0%, 100%": { boxShadow: "0 2px 12px rgba(0,0,0,0.06)" },
                "50%":       { boxShadow: "0 4px 24px rgba(0,0,0,0.14)" },
              },
              "@media (prefers-reduced-motion: reduce)": { animation: "none" },
              display: "flex", flexDirection: "column", gap: 2,
            }}>
              {/* Person row */}
              <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                {/* Avatar with dual ripple rings — signals live/active state */}
                <Box sx={{ position: "relative", flexShrink: 0, width: 44, height: 44 }}>
                  <Box sx={{
                    position: "absolute", inset: 0, borderRadius: "50%",
                    border: "2px solid", borderColor: "warning.main",
                    animation: "knock-ripple 2s ease-out infinite",
                    "@keyframes knock-ripple": {
                      "0%":   { transform: "scale(1)", opacity: 0.8 },
                      "100%": { transform: "scale(2.1)", opacity: 0 },
                    },
                    "@media (prefers-reduced-motion: reduce)": { animation: "none" },
                  }} />
                  <Box sx={{
                    position: "absolute", inset: 0, borderRadius: "50%",
                    border: "2px solid", borderColor: "warning.light",
                    animation: "knock-ripple 2s ease-out 0.7s infinite",
                    "@media (prefers-reduced-motion: reduce)": { animation: "none" },
                  }} />
                  <Avatar sx={{
                    width: 44, height: 44, fontWeight: 700,
                    bgcolor: "warning.main", color: "warning.contrastText",
                  }}>
                    {getInitials(req.displayName)}
                  </Avatar>
                </Box>

                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>
                    {req.displayName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Requesting to join
                  </Typography>
                </Box>
              </Box>

              {/* Actions — Admit is primary (fullWidth + large per Fitts's Law),
                  Deny is secondary (outlined), variant change signals priority per Hick's Law. */}
              <Box sx={{ display: "flex", gap: 1 }}>
                <Button
                  variant="contained" color="success" fullWidth size="large"
                  onClick={() => admitPeer(req.peerId)}
                  sx={{ fontWeight: 700 }}
                >
                  Admit
                </Button>
                <Button
                  variant="outlined" color="error" fullWidth size="large"
                  onClick={() => denyPeer(req.peerId)}
                  sx={{ fontWeight: 600 }}
                >
                  Deny
                </Button>
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
};

export default VideoChat;
