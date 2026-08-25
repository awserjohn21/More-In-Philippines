import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  useTheme,
  useMediaQuery,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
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
import PushPinIcon from "@mui/icons-material/PushPin";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import GridViewIcon from "@mui/icons-material/GridView";
import ViewSidebarIcon from "@mui/icons-material/ViewSidebar";
import PanToolIcon from "@mui/icons-material/PanTool";
import PanToolOutlinedIcon from "@mui/icons-material/PanToolOutlined";
import PeopleOutlinedIcon from "@mui/icons-material/PeopleOutlined";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import Badge from "@mui/material/Badge";
import CircularProgress from "@mui/material/CircularProgress";
import DeviceSettingsDialog from "./DeviceSettingsDialog";
import AudioDspStatusIndicator from "./AudioDspStatusIndicator";
import RecoveryFallback from "./RecoveryFallback";
import { useCallTypes } from "../States/GlobalTypes";
import { useTokenState } from "../States/AuthStates";
import { PEER_CONFIG, PRESENCE_WS_URL } from "../../config/api";
import { stopAllLocalMediaTracks } from "../Utils/MediaTrackUtils";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { applyRnnoiseToStream } from "../Utils/NoiseSuppression";
import { applyVoiceEnhancementToStream } from "../Utils/VoiceEnhancement";
import { buildAudioConstraint } from "../Utils/buildAudioConstraint";
import { DspStatus, dspLog, logPipelineSummary } from "../Utils/AudioDspTypes";
import {
  dropNativeNoiseSuppression,
  enableNativeNoiseSuppressionFallback,
  readsNativeNoiseSuppression,
} from "../Utils/AudioDspFallback";
import { acquireWithRecovery, MediaUnrecoverableError } from "../Utils/MediaRecovery";
import type { RecoverySnapshot } from "../Utils/SessionRecovery";
import { getInitials } from "./participantVisuals";

interface VideoChatProps {
  displayName: string;
  onEndCall: () => void;
  cameraDeviceId?: string;
  micDeviceId?: string;
  noiseCancellation?: boolean;
  voiceEnhancement?: boolean;
  /** Reports a mid-call change to the audio prefs back to the owner (SessionPage),
   * which holds this state — the dialog's toggles used to be discarded entirely. */
  onAudioPrefsChange?: (prefs: { noiseCancellation: boolean; voiceEnhancement: boolean }) => void;
  onScreenShareChange?: (isSharing: boolean) => void;
  role?: string | null;
  onLobbyStateChange?: (state: LobbyState) => void;
  /** Elapsed call time, owned by SessionPage. Passed in rather than counted here:
   *  this component previously ran its own interval from mount, which drifted from
   *  the header's (that one starts on isInCall and resets), so the room showed two
   *  different times. One source, shown in both places. */
  elapsedSeconds?: number;
  /** Roster state lifted to SessionPage so the room panel's People tab can render
   *  it. Media/presence state stays owned here; this only mirrors it outward. */
  onRosterChange?: (roster: RoomRosterState) => void;
  /** Filled with a sender so the panel (which owns the document list) can present
   *  through this component's presence socket instead of opening a second one. */
  presentSenderRef?: React.MutableRefObject<((doc: PresentedDoc | null) => void) | null>;
  /** A peer started or stopped presenting a document. */
  onRemoteDocPresented?: (doc: PresentedDoc | null) => void;
  /** Control-bar buttons for the room panel, owned by SessionPage. */
  onOpenPanel?: (tab: "chat" | "people") => void;
  panelUnreadCount?: number;
  /** Band-3 element of SessionPage's 3-band shell. When set, the controls bar
   *  renders into it through a portal instead of sitting inline under the video
   *  column — that yields the spec's real full-width control band without lifting
   *  mic/cam/share/hand/layout state (~15 values) out of this component, which is
   *  the interface change the plan flagged as the expensive part. React context
   *  and event bubbling both follow portals, so behaviour is unchanged. */
  controlsContainer?: HTMLElement | null;
}

/** Renders the controls bar into the shell's control band when one exists, and
 *  inline (the pre-band card treatment) when it does not — e.g. during lobby,
 *  before SessionPage mounts the band. */
function ControlsHost({ container, children }: { container?: HTMLElement | null; children: React.ReactNode }) {
  return container ? createPortal(children, container) : <>{children}</>;
}

/** Snapshot of the roster-relevant state VideoConference owns, mirrored out so
 *  the room panel can render the People tab without duplicating the machinery. */
/** Mirrors SessionDocuments' SessionDoc; declared here to keep the presence
 *  layer from importing the panel. */
export interface PresentedDoc {
  id: number;
  title: string;
  body: string;
  author: string;
}

export interface RoomRosterState {
  participants: [string, string][];
  localPeerId: string;
  activeSpeakers: Set<string>;
  pinnedPeerId: string | null;
  raisedHands: Set<string>;
  handRaised: boolean;
  togglePin: (peerId: string) => void;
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
  doc?: PresentedDoc | null;
}

type LobbyState = "joining" | "waiting" | "admitted" | "denied" | "full" | "unreachable";

type ConnectionQuality = "good" | "fair" | "poor" | "none";

const formatElapsed = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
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
  isPinned: boolean;
  onTogglePin: (peerId: string) => void;
  remoteMuted: boolean;
}

const RemoteGridTile = React.memo(({ peerId, attachVideoRef, displayName, isActiveSpeaker, isPinned, onTogglePin, remoteMuted }: RemoteGridTileProps) => {
  const videoRef = useCallback(
    (el: HTMLVideoElement | null) => attachVideoRef(peerId, el),
    [peerId, attachVideoRef],
  );
  return (
    <Box sx={{
      position: "relative",
      // Single-column gallery below 640px per the mobile spec — a 160px basis
      // otherwise packs two tiles per row on a phone and neither is legible.
      flex: { xs: "1 1 100%", sm: "1 1 160px" }, minWidth: 0,
      aspectRatio: "16/9", bgcolor: "brand.surface2", borderRadius: 2, overflow: "hidden",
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
        <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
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
      <Tooltip title={isPinned ? "Unpin" : "Pin to speaker view"}>
        <IconButton
          size="small"
          onClick={() => onTogglePin(peerId)}
          sx={{ position: "absolute", top: 8, right: 8, zIndex: 3, bgcolor: "rgba(0,0,0,0.45)", "@media (max-width: 640px)": { width: 44, height: 44 }, color: isPinned ? "primary.light" : "text.primary", "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
        >
          {isPinned ? <PushPinIcon fontSize="small" /> : <PushPinOutlinedIcon fontSize="small" />}
        </IconButton>
      </Tooltip>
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
      position: "relative",
      // 96px filmstrip tiles on phones, per the mobile spec; the fluid clamp keeps
      // its existing behaviour above that width (13vw would collapse to ~47px on a
      // phone and clamp to 90px, so this is a small, deliberate bump to spec).
      flex: "0 0 clamp(90px, 13vw, 150px)",
      "@media (max-width: 640px)": { flex: "0 0 96px" },
      aspectRatio: "16/9",
      bgcolor: "brand.surface2", borderRadius: 1.5, overflow: "hidden",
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
            <Box sx={{ position: "absolute", inset: 0, bgcolor: "brand.surface2", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 20 }} />
            </Box>
          )}
          <NameBar small>
            {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 12 }} />}
            <Typography variant="caption" sx={{ color: "text.primary", fontWeight: 700, fontSize: "0.72rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>You</Typography>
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
            <Typography variant="caption" sx={{ color: "text.primary", fontWeight: 700, fontSize: "0.72rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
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
  onAudioPrefsChange,
  onScreenShareChange,
  role,
  onLobbyStateChange,
  elapsedSeconds,
  onRosterChange,
  presentSenderRef,
  onRemoteDocPresented,
  onOpenPanel,
  panelUnreadCount = 0,
  controlsContainer,
}) => {
  const theme = useTheme();
  // Phone breakpoint from the mobile spec (≤640px), matching the CSS media queries
  // in Chat.css so the sheet, the hidden rail and this bar all switch together.
  const isPhone = useMediaQuery("(max-width:640px)");
  // Overflow menu for the controls the phone bar demotes. Desktop never opens it.
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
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
    setAudioDspStatus,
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

  // Gallery/speaker layout (design brief §3). Deliberately independent of
  // spotlightPeerId/isSharingScreen above: screen sharing always wins and keeps
  // using its own existing render path unchanged below, so this state and the
  // new render branch it drives can only ever run while nobody is sharing.
  const [layoutMode, setLayoutMode] = useState<"gallery" | "speaker">("gallery");
  const [pinnedPeerId, setPinnedPeerId] = useState<string | null>(null);
  const [activeSpeakers, setActiveSpeakers] = useState<Set<string>>(new Set());
  const [showAudioPrompt, setShowAudioPrompt] = useState(false);
  // Raise hand (Stage 6 phase 5) — relayed room-wide via the presence socket
  // (RoomBroadcast on the backend), same pattern as screen-share start/stop.
  const [raisedHands, setRaisedHands] = useState<Set<string>>(new Set());
  const [handRaised, setHandRaised] = useState(false);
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

  // Quality. (Elapsed time is owned by SessionPage's header band — this
  // component deliberately keeps no timer of its own, so the two can't drift.)
  const [connQuality, setConnQuality] = useState<ConnectionQuality>("none");

  // Audio pipeline cleanup
  const rnnoiseCleanupRef = useRef<(() => void) | null>(null);
  const enhanceCleanupRef = useRef<(() => void) | null>(null);
  // One AudioContext shared by both DSP stages. Previously each stage built its own and
  // they ran chained — two graphs and two lots of buffer latency for one pipeline.
  const dspContextRef = useRef<AudioContext | null>(null);
  // Cancels the pending 5s "is audio actually flowing?" check on teardown/rebuild.
  const signalCheckTimerRef = useRef<number | null>(null);
  // Generation counter for DSP chain builds. Bumped at the start of every acquisition
  // and every mid-call toggle; a build only commits its result to shared refs if this
  // counter still matches the value it captured when it started — otherwise a newer
  // build has already superseded it and it self-cleans instead of stomping fresher
  // state. Needed because StrictMode double-invokes the acquisition effect in dev,
  // so two builds can genuinely be in flight at once.
  const dspRunIdRef = useRef(0);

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

  // Drop a pin that no longer points at anyone in the room, rather than hooking
  // into the websocket message handler — this is plain React state derived from
  // the roster the store already maintains, so it can't affect the fragile
  // screen-share message-processing path at all.
  useEffect(() => {
    if (!pinnedPeerId) return;
    if (pinnedPeerId === localPeerId) return;
    if (!remotePeerIds.includes(pinnedPeerId)) setPinnedPeerId(null);
  }, [pinnedPeerId, remotePeerIds, localPeerId]);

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

  /** Tears down both DSP stages and the shared context. Safe to call repeatedly. */
  const teardownDspChain = () => {
    if (signalCheckTimerRef.current !== null) {
      window.clearTimeout(signalCheckTimerRef.current);
      signalCheckTimerRef.current = null;
    }
    // Stage cleanups disconnect their nodes; the context is ours to close afterwards.
    rnnoiseCleanupRef.current?.(); rnnoiseCleanupRef.current = null;
    enhanceCleanupRef.current?.(); enhanceCleanupRef.current = null;
    dspContextRef.current?.close().catch(() => {});
    dspContextRef.current = null;
  };

  /**
   * Late-failure watchdog. Ordering protects us at setup time, but an AudioContext can
   * be suspended *after* it was running (backgrounded tab, autoplay policy, device
   * change) — and by then native suppression has already been dropped. This is the one
   * case ordering cannot cover, so it is where the fallback genuinely earns its place.
   */
  const attachDspContextWatchdog = (ctx: AudioContext) => {
    // Read through a function so TypeScript doesn't narrow `state` across the await —
    // `resume()` mutates it, which narrowing can't see.
    const stateOf = (): AudioContextState => ctx.state;

    ctx.onstatechange = async () => {
      if (ctx !== dspContextRef.current) return;   // stale context from a previous chain
      if (stateOf() === "running") return;
      if (stateOf() === "closed") return;          // ordinary teardown

      dspLog.warn(`rnnoise: context ${stateOf()} — attempting resume`);
      try {
        await ctx.resume();
        if (stateOf() === "running") {
          dspLog.info("rnnoise: context resumed, chain intact");
          return;
        }
      } catch { /* fall through to the fallback */ }

      dspLog.error("rnnoise: LOST — context could not be resumed");
      const raw = rawStreamRef.current;
      const restored = raw ? await enableNativeNoiseSuppressionFallback(raw) : false;
      setAudioDspStatus({
        rnnoise: restored ? "fallback-native" : "failed",
        nativeSuppression: restored,
      });
    };
  };

  /**
   * Samples input vs output peak once, a few seconds in. This is the only signal that
   * proves audio is *flowing* rather than merely wired up — a silent chain and a
   * healthy one are indistinguishable in every other log line.
   *
   * Deliberately uses its own throwaway AudioContext per stream rather than tapping
   * `dspContextRef.current` — the same pattern `attachSpeakerAnalyser` already uses
   * for the speaking indicator below. A first version reused the live DSP context to
   * add a second `MediaStreamAudioSourceNode` onto a track already wired into that
   * context's graph, which read as permanent silence — Chromium does not reliably fan
   * a track out to a source node created after the fact in the same context. A fresh,
   * dedicated context per tap sidesteps that entirely and matches the codebase's own
   * proven approach instead of inventing a second, less reliable one.
   */
  const scheduleSignalCheck = (rawStream: MediaStream, processedStream: MediaStream) => {
    signalCheckTimerRef.current = window.setTimeout(async () => {
      signalCheckTimerRef.current = null;

      // An AnalyserNode reads all-zero if sampled the instant it's connected — its
      // internal buffer needs at least one real processing block of audio to have
      // flowed through it first. Sampling repeatedly over a short window and taking
      // the max avoids reporting a false "-inf" on a perfectly healthy, just-quiet
      // moment of speech.
      // Reports *why* a side reads silent, not just that it does — a muted track, a
      // dead track, and genuine silence on a live track all look identical as a bare
      // number, and told apart it's the difference between "as expected" and "a bug."
      const peakOf = async (
        stream: MediaStream,
      ): Promise<{ peak: number; state: string }> => {
        const track = stream.getAudioTracks()[0];
        if (!track) return { peak: 0, state: "no-track" };
        if (!track.enabled) return { peak: 0, state: "disabled(muted)" };
        if (track.readyState !== "live") return { peak: 0, state: track.readyState };

        const tapCtx = new AudioContext();
        try {
          if (tapCtx.state === "suspended") await tapCtx.resume();
          const node = tapCtx.createMediaStreamSource(stream);
          const analyser = tapCtx.createAnalyser();
          analyser.fftSize = 512;
          node.connect(analyser);
          const buf = new Uint8Array(analyser.fftSize);

          // Time-domain, not frequency-domain: this mirrors `attachSpeakerAnalyser`'s
          // speaking-detector below (the one proven analyser tap in this file) exactly.
          // getByteFrequencyData depends on the analyser's minDecibels/maxDecibels
          // range and heavier default smoothing; two independent attempts using it
          // here both read permanent silence on a genuinely live, speaking mic.
          // getByteTimeDomainData is a direct waveform read, immune to both.
          let peak = 0;
          for (let sample = 0; sample < 4; sample++) {
            await new Promise((r) => window.setTimeout(r, 50));
            analyser.getByteTimeDomainData(buf);
            for (const v of buf) {
              const amplitude = Math.abs(v - 128) / 128;
              if (amplitude > peak) peak = amplitude;
            }
          }
          return { peak, state: "live" };
        } finally {
          tapCtx.close().catch(() => {});
        }
      };

      // `peak` is already a 0..1 amplitude ratio (time-domain), not a 0..255 byte
      // magnitude — no /255 normalization needed here, unlike a frequency-domain read.
      const toDb = (peak: number) => (peak === 0 ? "-inf" : `${Math.round(20 * Math.log10(peak))}`);
      const [input, output] = await Promise.all([peakOf(rawStream), peakOf(processedStream)]);
      dspLog.info(
        `signal check (5s) — input ${toDb(input.peak)}dB [${input.state}], ` +
          `output ${toDb(output.peak)}dB [${output.state}]`,
      );
    }, 5000);
  };

interface DspChainResult {
  stream: MediaStream;
  ctx: AudioContext | null;
  cleanupRnnoise: (() => void) | null;
  cleanupVoice: (() => void) | null;
  rnnoise: DspStatus;
  voiceEnhancement: DspStatus;
  nativeSuppression: boolean;
  sampleRate: number;
  channelCount: number;
}

/**
 * Builds the outgoing audio chain on top of `rawStream`. Deliberately writes to NO
 * shared ref or store — it only constructs local resources and reports what it built.
 *
 * Why: React StrictMode double-invokes the acquisition effect in dev, so two calls to
 * this function can be in flight at once. If this function committed straight to
 * `dspContextRef`/the cleanup refs/`audioDspStatus` as it went, whichever run finished
 * first would have its live AudioContext closed out from under it by the second run's
 * `teardownDspChain()`, and whichever finished last would win regardless of which one
 * was actually still wanted — exactly the "wasm loaded twice, context closed mid-setup,
 * wrong final status" failure this comment is here to prevent a regression of. The
 * caller commits the result via `commitDspChain` only after confirming, via the
 * generation counter, that no newer call has started since.
 */
const buildDspChain = async (
  rawStream: MediaStream,
  prefs: { noiseCancellation: boolean; voiceEnhancement: boolean },
): Promise<DspChainResult> => {
  const settings = rawStream.getAudioTracks()[0]?.getSettings();
  dspLog.info(
    `mic granted — ${settings?.sampleRate ?? "?"}Hz ${settings?.channelCount ?? "?"}ch ` +
      `native-ns=${settings?.noiseSuppression ?? "?"} aec=${settings?.echoCancellation ?? "?"} ` +
      `agc=${settings?.autoGainControl ?? "?"}`,
  );

  let stream = rawStream;
  let rnnoise: DspStatus = "disabled";
  let eq: DspStatus = "disabled";
  let cleanupRnnoise: (() => void) | null = null;
  let cleanupVoice: (() => void) | null = null;

  const ctx = (prefs.noiseCancellation || prefs.voiceEnhancement)
    ? new AudioContext({ sampleRate: 48000 })
    : null;

  if (prefs.noiseCancellation && ctx) {
    const result = await applyRnnoiseToStream(stream, ctx);
    stream = result.stream;
    cleanupRnnoise = result.cleanup;
    rnnoise = result.status;
  }

  // Normally the acquisition constraint already turned native suppression off (that is
  // the only point Chrome honours it), so there is nothing to do here — checking first
  // avoids a redundant applyConstraints call that Chrome ignores and that would log a
  // misleading "KEPT ON" warning about a state that was never on.
  //
  // The live drop below still matters for the mid-call toggle turning RNNoise back ON,
  // where re-acquiring would drop the mic, and for browsers that do honour live changes.
  if (rnnoise === "active" && readsNativeNoiseSuppression(rawStream)) {
    await dropNativeNoiseSuppression(rawStream);
  } else if (rnnoise !== "active" && prefs.noiseCancellation) {
    dspLog.warn("native-ns: kept on — rnnoise never confirmed");
  }

  if (prefs.voiceEnhancement && ctx) {
    const result = await applyVoiceEnhancementToStream(stream, ctx);
    stream = result.stream;
    cleanupVoice = result.cleanup;
    eq = result.status;
  }

  return {
    stream,
    ctx,
    cleanupRnnoise,
    cleanupVoice,
    rnnoise,
    voiceEnhancement: eq,
    nativeSuppression: readsNativeNoiseSuppression(rawStream),
    sampleRate: settings?.sampleRate ?? 48000,
    channelCount: settings?.channelCount ?? 1,
  };
};

  /** Discards a build that lost the race — releases only what it created itself, never
   * touching a shared ref, since a newer build may already own them. */
  const discardStaleDspChain = (built: DspChainResult) => {
    dspLog.warn("toggle/acquire: superseded by a newer run — discarding");
    built.cleanupRnnoise?.();
    built.cleanupVoice?.();
    built.ctx?.close().catch(() => {});
    built.stream.getAudioTracks().forEach((t) => t.stop());
  };

  /** Writes a winning build's result into the shared refs and status store. Only ever
   * called after confirming, via `dspRunIdRef`, that no newer build has started since. */
  const commitDspChain = (built: DspChainResult, rawStream: MediaStream) => {
    dspContextRef.current = built.ctx;
    rnnoiseCleanupRef.current = built.cleanupRnnoise;
    enhanceCleanupRef.current = built.cleanupVoice;
    if (built.ctx) attachDspContextWatchdog(built.ctx);

    setAudioDspStatus({
      rnnoise: built.rnnoise,
      voiceEnhancement: built.voiceEnhancement,
      nativeSuppression: built.nativeSuppression,
    });
    logPipelineSummary(
      {
        rnnoise: built.rnnoise,
        voiceEnhancement: built.voiceEnhancement,
        nativeSuppression: built.nativeSuppression,
        updatedAt: Date.now(),
      },
      built.sampleRate,
      built.channelCount,
    );
    scheduleSignalCheck(rawStream, built.stream);
  };

  /**
   * Rebuilds the DSP chain mid-call from the retained raw stream — no second
   * `getUserMedia`, so the mic never drops and no permission prompt reappears.
   *
   * Before this existed the in-session settings dialog discarded its result entirely,
   * so toggling noise cancellation during a call did nothing at all.
   */
  const reapplyAudioDsp = async (prefs: {
    noiseCancellation: boolean;
    voiceEnhancement: boolean;
  }) => {
    const raw = rawStreamRef.current;
    if (!raw) return;

    const runId = ++dspRunIdRef.current;

    dspLog.info(
      `toggle: rnnoise=${prefs.noiseCancellation ? "on" : "off"} ` +
        `eq=${prefs.voiceEnhancement ? "on" : "off"} — rebuilding from retained raw stream`,
    );

    teardownDspChain();

    // Turning RNNoise off leaves this stream with no suppression at all, because it was
    // acquired with native suppression off on the assumption RNNoise would carry it.
    // Try to restore it live first — Chrome ignores that, so fall back to a full
    // re-acquire, which is the only thing Chrome honours. Accepts a brief mic re-grab as
    // the cost of not leaving the user unprotected.
    if (!prefs.noiseCancellation && !readsNativeNoiseSuppression(raw)) {
      const restored = await enableNativeNoiseSuppressionFallback(raw);
      if (!restored) {
        dspLog.warn("toggle: live restore refused — re-acquiring mic to regain suppression");
        raw.getTracks().forEach((t) => t.stop());
        const reacquired = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: buildAudioConstraint({ micDeviceId, forceNativeSuppression: true }),
        });
        if (runId !== dspRunIdRef.current) {
          reacquired.getTracks().forEach((t) => t.stop());
          return;
        }
        // Preserve the existing video track — this re-grab is audio-only, so the camera
        // is untouched and must not be dropped from the outgoing stream.
        const video = localStreamRef.current?.getVideoTracks() ?? [];
        const merged = new MediaStream([...video, ...reacquired.getAudioTracks()]);
        rawStreamRef.current = merged;
        const rebuilt = await buildDspChain(merged, prefs);
        if (runId !== dspRunIdRef.current) {
          discardStaleDspChain(rebuilt);
          return;
        }
        commitDspChain(rebuilt, merged);
        localStreamRef.current = rebuilt.stream;
        replaceAudioTrackInPeers(rebuilt.stream.getAudioTracks()[0] ?? null);
        attachSpeakerAnalyser("__local__", rebuilt.stream);
        dspLog.info("toggle: re-acquired with native suppression on");
        return;
      }
    }

    const built = await buildDspChain(raw, prefs);

    if (runId !== dspRunIdRef.current) {
      discardStaleDspChain(built);
      return;
    }
    commitDspChain(built, raw);
    const stream = built.stream;

    const previous = localStreamRef.current;
    localStreamRef.current = stream;

    const audioTrack = stream.getAudioTracks()[0] ?? null;
    replaceAudioTrackInPeers(audioTrack);
    attachSpeakerAnalyser("__local__", stream);

    // Stop only the superseded processed tracks — never the raw capture, which the
    // next rebuild still needs.
    if (previous && previous !== stream && previous !== raw) {
      previous.getAudioTracks().forEach((t) => { if (t !== audioTrack) t.stop(); });
    }

    const senderCount = Object.values(peerRef.current?.connections ?? {})
      .reduce<number>((n, conns) => n + (conns as unknown[]).length, 0);
    dspLog.info(`toggle: track swapped in ${senderCount} peer sender(s), analyser reattached`);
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

  const confirmStopScreenShare = async () => {
    const confirmed = await showConfirm(
      "Stop screen sharing?",
      "Everyone in the session will stop seeing your screen.",
      "Stop sharing",
      "Keep sharing"
    );
    if (confirmed) stopScreenShare();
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

  // Published through the same presence socket as raise-hand. Late joiners do
  // not receive the current document (no replay), matching raise-hand's limits.
  useEffect(() => {
    if (!presentSenderRef) return;
    presentSenderRef.current = (doc: PresentedDoc | null) => {
      socketRef.current?.send(JSON.stringify(
        doc
          ? { type: "present-doc", room, from: openPeerIdRef.current, doc }
          : { type: "stop-present-doc", room, from: openPeerIdRef.current }
      ));
    };
    return () => { presentSenderRef.current = null; };
  }, [presentSenderRef, room, socketRef]);

  const toggleRaiseHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    socketRef.current?.send(JSON.stringify({
      type: next ? "raise-hand" : "lower-hand",
      room,
      from: openPeerIdRef.current,
    }));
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

      if (type === "raise-hand" && from) {
        setRaisedHands((prev) => new Set(prev).add(from));
        return;
      }

      if (type === "lower-hand" && from) {
        setRaisedHands((prev) => {
          if (!prev.has(from)) return prev;
          const next = new Set(prev);
          next.delete(from);
          return next;
        });
        return;
      }

      if (type === "present-doc" && from && from !== openPeerIdRef.current) {
        onRemoteDocPresented?.(msg.doc ?? null);
        return;
      }

      if (type === "stop-present-doc" && from && from !== openPeerIdRef.current) {
        onRemoteDocPresented?.(null);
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
        setRaisedHands((prev) => {
          if (!prev.has(from)) return prev;
          const next = new Set(prev);
          next.delete(from);
          return next;
        });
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
      // Native suppression is requested OFF when RNNoise is wanted and the environment
      // looks capable — Chrome only honours this constraint at acquisition time, and
      // leaving it on meant both suppressors stacked (audibly worse voice). If RNNoise
      // then fails anyway, the .then() below re-acquires with suppression forced on, so
      // "neither suppressor running" is still unreachable. See buildAudioConstraint.
      const audioConstraint = buildAudioConstraint({ micDeviceId, noiseCancellation });

      acquireWithRecovery({
        constraints: { video: videoConstraint, audio: audioConstraint },
        closeAudioContexts: () => {
          teardownDspChain();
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
          // Generation guard: React StrictMode double-invokes this effect in dev, so
          // two acquisitions can be in flight together. Whichever finishes last wins;
          // the other discards its own work below instead of corrupting shared state.
          const runId = ++dspRunIdRef.current;
          rawStreamRef.current = rawStream;
          teardownDspChain();

          const built = await buildDspChain(rawStream, {
            noiseCancellation,
            voiceEnhancement,
          });

          if (runId !== dspRunIdRef.current) {
            discardStaleDspChain(built);
            // This run's own camera/mic grab is orphaned once a newer run has taken
            // over rawStreamRef — release the hardware rather than leak it.
            if (rawStreamRef.current !== rawStream) {
              rawStream.getTracks().forEach((t) => t.stop());
            }
            return;
          }
          // We acquired with native suppression OFF betting RNNoise would start. If that
          // bet lost, this stream has no suppression of any kind — the exact unsafe state
          // this whole ticket exists to prevent. Chrome won't let us switch it back on a
          // live track, so re-acquire with it forced on. Rare path: the capability check
          // already passed, so this only fires on a genuine runtime failure (blocked
          // worklet fetch, WASM error).
          let active = built;
          let activeRaw = rawStream;

          if (noiseCancellation && built.rnnoise !== "active" && !built.nativeSuppression) {
            dspLog.warn("re-acquiring mic with native suppression forced on — rnnoise failed");
            discardStaleDspChain(built);
            rawStream.getTracks().forEach((t) => t.stop());
            const retryId = ++dspRunIdRef.current;
            const retryStream = await navigator.mediaDevices.getUserMedia({
              video: videoConstraint,
              audio: buildAudioConstraint({ micDeviceId, forceNativeSuppression: true }),
            });
            if (retryId !== dspRunIdRef.current) {
              retryStream.getTracks().forEach((t) => t.stop());
              return;
            }
            rawStreamRef.current = retryStream;
            // voiceEnhancement only — RNNoise is known broken in this session, and
            // retrying it would just fail again and re-enter this branch.
            const retryBuilt = await buildDspChain(retryStream, {
              noiseCancellation: false,
              voiceEnhancement,
            });
            if (retryId !== dspRunIdRef.current) {
              discardStaleDspChain(retryBuilt);
              return;
            }
            active = retryBuilt;
            activeRaw = retryStream;
          }

          commitDspChain(active, activeRaw);
          const stream = active.stream;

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
      // Invalidates any acquisition/toggle still in flight (StrictMode's phantom
      // remount or a genuine unmount) so it self-cleans on resolution instead of
      // committing to refs belonging to a torn-down (or already-replaced) instance.
      dspRunIdRef.current += 1;
      screenTrackRef.current?.stop(); screenTrackRef.current = null;
      cameraStreamRef.current = null;
      // Routes through the shared teardown so the DSP AudioContext is closed too —
      // calling the stage cleanups alone would leak it now that both stages share one.
      teardownDspChain();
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

  // Speaker layout's focused participant (design brief: "pinned, else the
  // speaking participant"). Only ever consulted when spotlightPeerId is falsy —
  // screen sharing already forces its own layout via spotlightPeerId above, so
  // this can't run at the same time as that path.
  const remoteActiveSpeakerId = remotePeerIds.find((id) => activeSpeakers.has(id));
  const focusedPeerId = pinnedPeerId ?? remoteActiveSpeakerId ?? remotePeerIds[0] ?? localPeerId;
  const isFocusedLocal = focusedPeerId === localPeerId;
  const focusedVideoRef = useCallback(
    (el: HTMLVideoElement | null) => { if (!isFocusedLocal && focusedPeerId) attachVideoRef(focusedPeerId, el); },
    [focusedPeerId, isFocusedLocal, attachVideoRef],
  );

  const participantList = Object.entries(participants);
  const isLocalSpotlighted = spotlightPeerId === localPeerId;

  const togglePinFromRoster = useCallback((peerId: string) => {
    setPinnedPeerId((prev) => (prev === peerId ? null : peerId));
    setLayoutMode("speaker");
  }, []);

  // Mirror roster state out to SessionPage, which renders the People tab.
  useEffect(() => {
    onRosterChange?.({
      participants: Object.entries(participants),
      localPeerId,
      activeSpeakers,
      pinnedPeerId,
      raisedHands,
      handRaised,
      togglePin: togglePinFromRoster,
    });
  }, [participants, localPeerId, activeSpeakers, pinnedPeerId, raisedHands, handRaised, togglePinFromRoster, onRosterChange]);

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
          <Typography variant="h5" sx={{ color: "text.primary", fontWeight: 700, textAlign: "center" }}>
            This session has been officially ended.
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <CircularProgress size={18} sx={{ color: "text.secondary" }} />
            <Typography variant="body2" sx={{ color: "text.secondary" }}>Returning you now...</Typography>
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
            "0%, 100%": { boxShadow: `0 0 0 0 ${alpha(theme.palette.warning.main, 0.4)}` },
            "50%": { boxShadow: `0 0 0 6px ${alpha(theme.palette.warning.main, 0)}` },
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
            bgcolor: "brand.surface2", borderRadius: 2, overflow: "hidden",
            transition: "all 240ms ease",
          }}>
            <Tooltip title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}>
              <IconButton
                size="small"
                onClick={toggleFullscreen}
                sx={{
                  position: "absolute", top: "8px", right: "8px", zIndex: 3,
                  bgcolor: "rgba(0,0,0,0.45)", color: "text.primary",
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
                    bgcolor: "brand.surfaceRaise", borderRadius: 1, overflow: "hidden",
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
                        sx={{ position: "absolute", top: 2, right: 2, bgcolor: "rgba(0,0,0,0.5)", color: "text.primary", p: 0.25, "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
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
                      sx={{ position: "absolute", bottom: 8, right: 8, bgcolor: "rgba(0,0,0,0.45)", color: "text.primary", "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
                    >
                      <VideocamIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}

                <NameBar>
                  {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 14 }} />}
                  <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
                    Sharing screen · {displayName}
                  </Typography>
                </NameBar>
              </>
            ) : (
              // Remote peer is sharing — show their stream full-size
              <>
                {isCameraLoading ? (
                  <Skeleton variant="rectangular" sx={{ width: "100%", height: "100%", bgcolor: "brand.surfaceRaise" }} />
                ) : (
                  <video
                    ref={spotlightVideoRef}
                    autoPlay playsInline muted={remoteAudioMuted}
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                  />
                )}
                <NameBar>
                  <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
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
      ) : layoutMode === "speaker" ? (
        // SPEAKER MODE (design brief §3) — focused tile (pinned, else the active
        // speaker) + a column of everyone else. Only reachable when nobody is
        // screen sharing, so it can never interact with the block above.
        // Stacks on phones so the side column becomes a horizontal filmstrip under
        // the focused tile — a 200px column would take over half a 360px screen.
        // sx-only: the render tree is identical at every width, so this is not the
        // conditional-render class of change that produced the f7d8203 regression.
        <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 1 }}>
          <Box sx={{
            position: "relative", flex: 1, minWidth: 0, aspectRatio: "16/9",
            bgcolor: "brand.surface2", borderRadius: 2, overflow: "hidden",
          }}>
            {isFocusedLocal ? (
              <>
                {isCameraLoading && (
                  <Skeleton variant="rectangular" sx={{ position: "absolute", inset: 0, bgcolor: "brand.surfaceRaise", zIndex: 1 }} />
                )}
                {localStreamReady && (
                  <video ref={attachLocalVideo} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                )}
                {isCameraOff && (
                  <Box sx={{ position: "absolute", inset: 0, bgcolor: "brand.surface2", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 32 }} />
                  </Box>
                )}
                <NameBar>
                  {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 14 }} />}
                  <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
                    You · {displayName}
                  </Typography>
                </NameBar>
              </>
            ) : (
              <>
                <video
                  ref={focusedVideoRef}
                  autoPlay playsInline
                  style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
                <NameBar>
                  <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
                    {participants[focusedPeerId] || "Participant"}
                  </Typography>
                </NameBar>
              </>
            )}
            <Box sx={{
              position: "absolute", inset: 0, borderRadius: "inherit",
              border: "2.5px solid", borderColor: "success.main",
              pointerEvents: "none", zIndex: 2,
              opacity: activeSpeakers.has(isFocusedLocal ? "__local__" : focusedPeerId) ? 1 : 0,
              transition: "opacity 150ms ease",
            }} />
            {pinnedPeerId === focusedPeerId && (
              <Tooltip title="Unpin">
                <IconButton
                  size="small"
                  onClick={() => setPinnedPeerId(null)}
                  sx={{ position: "absolute", top: 8, right: 8, zIndex: 3, bgcolor: "rgba(0,0,0,0.45)", "@media (max-width: 640px)": { width: 44, height: 44 }, color: "text.primary", "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
                >
                  <PushPinIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Box>

          {/* Right column — everyone except whoever is focused. Reuses the same
              ThumbnailTile the sharing layout already relies on. */}
          <Box sx={{
            width: { xs: "100%", sm: 200 },
            flexShrink: 0,
            display: "flex",
            flexDirection: { xs: "row", sm: "column" },
            gap: 1,
            overflowY: { xs: "visible", sm: "auto" },
            overflowX: { xs: "auto", sm: "visible" },
            pb: { xs: 0.5, sm: 0 },
          }}>
            {!isFocusedLocal && (
              <ThumbnailTile
                id={localPeerId} isLocal
                localStreamReady={localStreamReady}
                attachLocalVideo={attachLocalVideo}
                isCameraOff={isCameraOff}
                isMuted={isMuted}
              />
            )}
            {remotePeerIds
              .filter((id) => id !== focusedPeerId)
              .map((id) => (
                <ThumbnailTile
                  key={id} id={id}
                  attachVideoRef={attachVideoRef}
                  displayName={participants[id] || "Participant"}
                  isActiveSpeaker={activeSpeakers.has(id)}
                />
              ))}
          </Box>
        </Box>
      ) : (
        // GRID MODE
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {/* Local tile */}
          <Box sx={{
            position: "relative",
      // Single-column gallery below 640px per the mobile spec — a 160px basis
      // otherwise packs two tiles per row on a phone and neither is legible.
      flex: { xs: "1 1 100%", sm: "1 1 160px" }, minWidth: 0,
            aspectRatio: "16/9", bgcolor: "brand.surface2", borderRadius: 2, overflow: "hidden",
            outline: "2px solid", outlineColor: "primary.main", outlineOffset: "2px",
          }}>
            {isCameraLoading && (
              <Skeleton variant="rectangular" sx={{ position: "absolute", inset: 0, bgcolor: "brand.surfaceRaise", zIndex: 1 }} />
            )}
            {localStreamReady && (
              <video ref={attachLocalVideo} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            )}
            {isCameraOff && (
              <Box sx={{ position: "absolute", inset: 0, bgcolor: "brand.surface2", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <VideocamOffIcon sx={{ color: "text.disabled", fontSize: 32 }} />
              </Box>
            )}
            <NameBar>
              {isMuted && <MicOffIcon sx={{ color: "error.main", fontSize: 14 }} />}
              <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 700, textShadow: "0 1px 4px rgba(0,0,0,0.9)", lineHeight: 1.2 }}>
                You · {displayName}
              </Typography>
              {role === "admin" && (
                <Typography variant="caption" sx={{ color: "warning.main", fontWeight: 700, ml: 0.25 }}>
                  HOST
                </Typography>
              )}
            </NameBar>
            <Box sx={{
              position: "absolute", inset: 0, borderRadius: "inherit",
              border: "2.5px solid", borderColor: "success.main",
              pointerEvents: "none", zIndex: 2,
              opacity: activeSpeakers.has("__local__") ? 1 : 0,
              transition: "opacity 150ms ease",
            }} />
            <Tooltip title={pinnedPeerId === localPeerId ? "Unpin" : "Pin to speaker view"}>
              <IconButton
                size="small"
                onClick={() => setPinnedPeerId((prev) => (prev === localPeerId ? null : localPeerId))}
                sx={{ position: "absolute", top: 8, right: 8, zIndex: 3, bgcolor: "rgba(0,0,0,0.45)", "@media (max-width: 640px)": { width: 44, height: 44 }, color: pinnedPeerId === localPeerId ? "primary.light" : "text.primary", "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
              >
                {pinnedPeerId === localPeerId ? <PushPinIcon fontSize="small" /> : <PushPinOutlinedIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
          </Box>

          {/* Remote tiles */}
          {remotePeerIds.map((peerId) => (
            <RemoteGridTile
              key={peerId}
              peerId={peerId}
              attachVideoRef={attachVideoRef}
              displayName={participants[peerId] || "Participant"}
              isActiveSpeaker={activeSpeakers.has(peerId)}
              isPinned={pinnedPeerId === peerId}
              onTogglePin={(id) => setPinnedPeerId((prev) => (prev === id ? null : id))}
              remoteMuted={remoteAudioMuted}
            />
          ))}
        </Box>
      )}

      {/* ── Controls bar ───────────────────────────────────────── */}
      <ControlsHost container={controlsContainer}>
      <Box sx={{
        // No wrapping any more: on phones every control is a circular icon, so the
        // whole bar fits one row. Wrapping only existed for the full-width text
        // exit buttons, which no longer render at that width.
        display: "flex", alignItems: "center", flexWrap: "nowrap", gap: { xs: 0.5, sm: 1 },
        // In the shell band it fills the band and lets the band own the chrome;
        // standalone it keeps the original card so the lobby view is unchanged.
        ...(controlsContainer
          ? { width: "100%", height: "100%", px: { xs: 2, sm: 3 } }
          : { bgcolor: "background.paper", borderRadius: 2, py: { xs: 1.5, sm: 1 }, px: { xs: 2, sm: 1.5 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }),
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
      }}>
        {/* Three equal zones (left timer / centre controls / right actions). The
            side zones are both flex:1, so the centre group lands dead-centre in the
            bar no matter how wide either side is — which is what keeps the lawyer's
            bar reading identically to the client's despite the extra End Session
            button. Previously the icons were pushed left by whatever sat to their
            right, so the two roles saw visibly different control layouts. */}
        <Box sx={{ display: "flex", alignItems: "center", flex: { sm: 1 }, minWidth: 0 }}>
          {/* Elapsed time. The value comes from SessionPage so this and the header
              band can never disagree. */}
          {elapsedSeconds !== undefined && (
            <Typography
              variant="caption"
              sx={{
                color: "text.secondary", fontWeight: 600,
                fontVariantNumeric: "tabular-nums", minWidth: "3ch",
              }}
            >
              {formatElapsed(elapsedSeconds)}
            </Typography>
          )}
        </Box>

        {/* Icon buttons + quality dot — flex:1 on mobile spreads them evenly (Fitts's Law). */}
        <Box sx={{ display: "flex", gap: 1, alignItems: "center", flex: { xs: 1, sm: "0 0 auto" }, justifyContent: { xs: "space-around", sm: "center" } }}>
          <Tooltip title={isMuted ? "Unmute" : "Mute"}>
            <IconButton onClick={toggleMute} size="medium" sx={{ color: isMuted ? "error.main" : "text.primary", bgcolor: isMuted ? "error.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isMuted ? "error.light" : "action.selected" } }}>
              {isMuted ? <MicOffIcon /> : <MicIcon />}
            </IconButton>
          </Tooltip>

          {/* Only renders when the audio chain is degraded — see the component. */}
          <AudioDspStatusIndicator />

          <Tooltip title={isCameraOff ? "Turn camera on" : "Turn camera off"}>
            <IconButton onClick={toggleCamera} size="medium" sx={{ color: isCameraOff ? "error.main" : "text.primary", bgcolor: isCameraOff ? "error.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isCameraOff ? "error.light" : "action.selected" } }}>
              {isCameraOff ? <VideocamOffIcon /> : <VideocamIcon />}
            </IconButton>
          </Tooltip>

          <Tooltip title={isSharingScreen ? "Stop sharing" : "Share screen"}>
            <IconButton
              onClick={isSharingScreen ? confirmStopScreenShare : () => setShowAudioPrompt(true)}
              size="medium"
              sx={{ color: isSharingScreen ? "primary.main" : "text.primary", bgcolor: isSharingScreen ? "primary.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isSharingScreen ? "primary.light" : "action.selected" } }}
            >
              {isSharingScreen ? <StopScreenShareIcon /> : <ScreenShareIcon />}
            </IconButton>
          </Tooltip>

          {/* Demoted into the More menu on phones, per the mobile spec's reduced bar
              (Mic/Cam/Share/Chat/Leave + More). Still reachable, one tap deeper. */}
          {!isPhone && (
            <Tooltip title={handRaised ? "Lower hand" : "Raise hand"}>
              <IconButton
                onClick={toggleRaiseHand}
                size="medium"
                sx={{ color: handRaised ? "warning.main" : "text.primary", bgcolor: handRaised ? "warning.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: handRaised ? "warning.light" : "action.selected" } }}
              >
                {handRaised ? <PanToolIcon /> : <PanToolOutlinedIcon />}
              </IconButton>
            </Tooltip>
          )}

          {onOpenPanel && (
            <>
              {/* Chat survives on the phone bar, People demotes — the spec's reduced
                  set names Chat specifically, and both open the same panel. */}
              {!isPhone && (
                <Tooltip title="People">
                  <IconButton
                    onClick={() => onOpenPanel("people")}
                    size="medium"
                    sx={{ color: "text.primary", bgcolor: "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: "action.selected" } }}
                  >
                    <Badge badgeContent={participantList.length} color="primary" max={99}>
                      <PeopleOutlinedIcon />
                    </Badge>
                  </IconButton>
                </Tooltip>
              )}

              <Tooltip title="Chat">
                <IconButton
                  onClick={() => onOpenPanel("chat")}
                  size="medium"
                  sx={{ color: "text.primary", bgcolor: "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: "action.selected" } }}
                >
                  <Badge badgeContent={panelUnreadCount} color="error" max={99}>
                    <ChatBubbleOutlineIcon />
                  </Badge>
                </IconButton>
              </Tooltip>
            </>
          )}

          {/* Gallery/speaker toggle — disabled while screen sharing, since that
              already forces its own spotlight layout regardless of this state. */}
          {!isPhone && !isSharingScreen && remotePeerIds.length > 0 && (
            <Tooltip title={layoutMode === "gallery" ? "Switch to speaker view" : "Switch to gallery view"}>
              <IconButton
                onClick={() => setLayoutMode((m) => (m === "gallery" ? "speaker" : "gallery"))}
                size="medium"
                sx={{ color: "text.primary", bgcolor: "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: "action.selected" } }}
              >
                {layoutMode === "gallery" ? <ViewSidebarIcon /> : <GridViewIcon />}
              </IconButton>
            </Tooltip>
          )}

          {!isPhone && (
            <Tooltip title="Device settings">
              <IconButton onClick={() => setShowSettings(true)} size="medium" sx={{ color: "text.primary", bgcolor: "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: "action.selected" } }}>
                <SettingsIcon />
              </IconButton>
            </Tooltip>
          )}

          {/* More — phone-only overflow holding everything the reduced bar demotes.
              Rendered inside the same centre zone so the bar stays balanced. */}
          {isPhone && (
            <Tooltip title="More">
              <IconButton
                onClick={(e) => setMoreAnchor(e.currentTarget)}
                size="medium"
                aria-label="More controls"
                aria-haspopup="true"
                sx={{ color: "text.primary", bgcolor: "action.hover", p: 1.5, "&:hover": { bgcolor: "action.selected" } }}
              >
                <MoreHorizIcon />
              </IconButton>
            </Tooltip>
          )}

          {remotePeerIds.length > 0 && (
            <Tooltip title={qualityLabel[connQuality]}>
              <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: qualityColor[connQuality], flexShrink: 0 }} />
            </Tooltip>
          )}
        </Box>

        {/* Right zone — session-exit actions. flex:1 mirrors the left zone so the
            centre group stays centred; both actions keep their own handlers. */}
        <Box sx={{
          display: "flex", alignItems: "center", gap: 1,
          flex: { sm: 1 }, justifyContent: { sm: "flex-end" },
        }}>
        {/* On phones these become circular icons matching the rest of the bar. As
            full-width text buttons they wrapped onto their own row, which is what
            made the phone bar read as two stacked strips rather than one control
            bar. Same handlers and same confirm dialogs either way — only the
            presentation differs, and the dialogs still carry the wording, so the
            destructive action is never a bare unlabelled tap. */}
        {isPhone ? (
          <>
            <Tooltip title="Leave call">
              <IconButton
                aria-label="Leave call"
                onClick={async () => {
                  const confirmed = await showConfirm("Leave call?", "This will disconnect you from the session.", "Leave Call", "Cancel");
                  if (confirmed) onEndCall();
                }}
                sx={{ p: 1.5, flexShrink: 0, bgcolor: "error.main", color: "error.contrastText", "&:hover": { bgcolor: "error.dark" } }}
              >
                <CallEndIcon />
              </IconButton>
            </Tooltip>

            {role === "admin" && (
              <Tooltip title="End session for all">
                <IconButton
                  aria-label="End session for all"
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
                  sx={{ p: 1.5, flexShrink: 0, color: "error.main", border: "1px solid", borderColor: "error.main", "&:hover": { bgcolor: "error.light" } }}
                >
                  <GavelIcon />
                </IconButton>
              </Tooltip>
            )}
          </>
        ) : (
          <>
            <Button
              variant="contained" color="error" size="large" startIcon={<CallEndIcon />}
              onClick={async () => {
                const confirmed = await showConfirm("Leave call?", "This will disconnect you from the session.", "Leave Call", "Cancel");
                if (confirmed) onEndCall();
              }}
              sx={{ flexShrink: 0 }}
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
                sx={{ flexShrink: 0 }}
              >
                End Session
              </Button>
            )}
          </>
        )}
        </Box>
      </Box>
      </ControlsHost>

      {/* Overflow for the phone bar's demoted controls. Rendered outside ControlsHost
          so the Menu portals from the document root rather than from inside the
          control band, which would clip it against the band's 82px height. */}
      <Menu
        anchorEl={moreAnchor}
        open={Boolean(moreAnchor)}
        onClose={() => setMoreAnchor(null)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        transformOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <MenuItem onClick={() => { setMoreAnchor(null); toggleRaiseHand(); }}>
          <ListItemIcon>
            {handRaised
              ? <PanToolIcon fontSize="small" sx={{ color: "warning.main" }} />
              : <PanToolOutlinedIcon fontSize="small" />}
          </ListItemIcon>
          <ListItemText>{handRaised ? "Lower hand" : "Raise hand"}</ListItemText>
        </MenuItem>

        {onOpenPanel && (
          <MenuItem onClick={() => { setMoreAnchor(null); onOpenPanel("people"); }}>
            <ListItemIcon><PeopleOutlinedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>People ({participantList.length})</ListItemText>
          </MenuItem>
        )}

        {!isSharingScreen && remotePeerIds.length > 0 && (
          <MenuItem onClick={() => { setMoreAnchor(null); setLayoutMode((m) => (m === "gallery" ? "speaker" : "gallery")); }}>
            <ListItemIcon>
              {layoutMode === "gallery" ? <ViewSidebarIcon fontSize="small" /> : <GridViewIcon fontSize="small" />}
            </ListItemIcon>
            <ListItemText>{layoutMode === "gallery" ? "Speaker view" : "Gallery view"}</ListItemText>
          </MenuItem>
        )}

        <MenuItem onClick={() => { setMoreAnchor(null); setShowSettings(true); }}>
          <ListItemIcon><SettingsIcon fontSize="small" /></ListItemIcon>
          <ListItemText>Device settings</ListItemText>
        </MenuItem>
      </Menu>

      {/* Participant roster now lives in the room panel's People tab
          (SessionPage → RoomPanel → ParticipantRoster); this component mirrors
          the state out via onRosterChange rather than rendering a second copy. */}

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
        // Seeded from the live prefs — previously omitted, so the dialog always showed
        // both stages as enabled regardless of how the call was actually running.
        initialNoiseCancel={noiseCancellation}
        initialVoiceEnhance={voiceEnhancement}
        onClose={(selected) => {
          setShowSettings(false);
          const changed =
            selected.noiseCancel !== noiseCancellation ||
            selected.voiceEnhance !== voiceEnhancement;
          if (!changed) return;
          // SessionPage owns these prefs; report up rather than shadowing in local
          // state, which would desync on the `key={sessionRetryKey}` remount.
          onAudioPrefsChange?.({
            noiseCancellation: selected.noiseCancel,
            voiceEnhancement: selected.voiceEnhance,
          });
          void reapplyAudioDsp({
            noiseCancellation: selected.noiseCancel,
            voiceEnhancement: selected.voiceEnhance,
          });
        }}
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
