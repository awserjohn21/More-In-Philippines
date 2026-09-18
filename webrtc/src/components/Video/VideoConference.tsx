import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import Peer, { type MediaConnection } from "peerjs";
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
  Divider,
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
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import ScreenShareIcon from "@mui/icons-material/ScreenShare";
import StopScreenShareIcon from "@mui/icons-material/StopScreenShare";
import FiberManualRecordIcon from "@mui/icons-material/FiberManualRecord";
import StopCircleIcon from "@mui/icons-material/StopCircle";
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
import RecoveryFallback from "./RecoveryFallback";
import { useCallTypes } from "../States/GlobalTypes";
import type { PeerConnections } from "../States/GlobalStates";
import { useTokenState } from "../States/AuthStates";
import { PEER_CONFIG, PRESENCE_WS_URL } from "../../config/api";
import api from "../Utils/apiClient";
import { stopAllLocalMediaTracks } from "../Utils/MediaTrackUtils";
import { logSessionEvent } from "../Utils/sessionEvents";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { applyRnnoiseToStream } from "../Utils/NoiseSuppression";
import { applyVoiceEnhancementToStream } from "../Utils/VoiceEnhancement";
import { acquireWithRecovery, MediaUnrecoverableError } from "../Utils/MediaRecovery";
import type { RecoverySnapshot } from "../Utils/SessionRecovery";
import { getInitials } from "./participantVisuals";
import { presenceLinkNotice, stateAfterDrop, type PresenceLinkState } from "./presenceLink";
import { STAGE_GUTTER_PX, fitTiles, fitPhoneTileHeight } from "./tileGeometry";

/**
 * `getDisplayMedia` is absent outright on iOS Safari and Android Chrome, so calling
 * it throws a TypeError rather than rejecting — which reached the generic catch and
 * told phone users to "check browser permissions" for something no permission grants.
 *
 * Probed rather than inferred from the viewport: a narrow desktop window is capable,
 * a wide tablet is not.
 */
const canCaptureDisplay = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.mediaDevices?.getDisplayMedia === "function";

interface VideoChatProps {
  displayName: string;
  onEndCall: () => void;
  cameraDeviceId?: string;
  micDeviceId?: string;
  /** Chosen audio output, applied to every remote element. Empty means system default. */
  speakerDeviceId?: string;
  noiseCancellation?: boolean;
  voiceEnhancement?: boolean;
  onScreenShareChange?: (isSharing: boolean) => void;
  role?: string | null;
  onLobbyStateChange?: (state: LobbyState) => void;
  /** Recording state — UI only, no actual recording. Owned by SessionPage. */
  isRecording?: boolean;
  /** Called when user clicks the Record button to toggle recording state. */
  onRecordingChange?: (recording: boolean) => void;
  /** Fired once MediaRecorder.onstop finalizes a Blob from recording. Null clears
   *  any previous recording (called at start to reset before capturing new one). */
  onRecordingReady?: (blob: Blob | null) => void;
  /** Bumped by the parent when the recording has been dealt with — downloaded or
   *  explicitly discarded — so leaving the room stops warning about losing it. A counter
   *  rather than a boolean because two successive recordings can both be saved. */
  recordingResolvedTick?: number;
  /** Appended to every exit confirmation: what leaving costs this viewer in documents.
   *  Composed by the parent, which owns the list — see `documentExitWarning`. */
  documentExitNote?: string;
  /** Roster state lifted to SessionPage so the room panel's People tab can render
   *  it. Media/presence state stays owned here; this only mirrors it outward. */
  onRosterChange?: (roster: RoomRosterState) => void;
  /** Filled with a sender so the panel (which owns the document list) can present
   *  through this component's presence socket instead of opening a second one. */
  presentSenderRef?: React.MutableRefObject<((doc: PresentedDoc | null) => void) | null>;
  /** Filled with a sender so the panel can open/close the shared editor for the whole
   *  room. Opening it locally would show it to the opener only — `selectedQuill` never
   *  leaves the lawyer's tab. */
  sharedEditorSenderRef?: React.MutableRefObject<((open: boolean) => void) | null>;
  /** A peer opened or closed the shared document editor. */
  onSharedEditorChange?: (open: boolean) => void;
  /** A peer started or stopped presenting a document. */
  onRemoteDocPresented?: (doc: PresentedDoc | null) => void;
  /**
   * Asked for when someone picks "Present a document" from the share control.
   *
   * The control bar cannot present on its own — the document list lives in the side panel,
   * and which document to show is a choice only that list can offer. So this raises the
   * request and the room opens the Docs tab, where every document already has its own
   * Present button. One place decides what presenting means.
   */
  onPresentDocumentRequest?: () => void;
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
 *  layer from importing the panel.
 *
 *  `body` is **HTML**, not plain text — it is extracted from Quill via
 *  `getSemanticHTML()` at present time and travels as JSON over the presence socket. Any
 *  consumer must sanitize before rendering (SessionPage does, via DOMPurify): it is
 *  peer-authored content arriving over a CRDT with no server-side validation. This
 *  component only relays it and never inspects it. */
export interface PresentedDoc {
  id: number;
  title: string;
  body: string;
  author: string;
  /** `"file"` means the body is empty and the bytes are fetched by each viewer. */
  kind?: "authored" | "upload" | "file";
  mimeType?: string;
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

type LobbyState =
  | "joining"
  | "waiting"
  | "admitted"
  | "denied"
  | "full"
  | "unreachable"
  /** The presence socket rejected our credentials, rather than being unreachable.
   *  Distinct because "Retry" can never fix it — the user has to sign in again. */
  | "unauthorized";

type ConnectionQuality = "good" | "fair" | "poor" | "none";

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

/**
 * Sizing for one gallery tile. Shared so the local tile and `RemoteGridTile` cannot
 * drift — they held a verbatim copy each. At most one fitted value is ever set:
 * desktop fits by width across a grid, phones by height down a column.
 */
const galleryTileSx = (tileWidth: number | null, tileHeight: number | null) => {
  // No aspect-ratio alongside a fitted height: it would re-derive one from the
  // full-column width and undo the fit. `object-fit: cover` absorbs the difference.
  if (tileHeight) return { flex: "0 0 auto", width: "100%", height: `${tileHeight}px` };
  if (tileWidth) return { flex: `0 0 ${tileWidth}px`, aspectRatio: "16/9" };
  // First paint, before the space has been measured.
  return { flex: { xs: "1 1 100%", sm: "1 1 160px" }, aspectRatio: "16/9" };
};

/**
 * Space the gallery may occupy. Width comes from the element (it never depends on
 * the tiles, which are laid out inside it), height from the gap between the
 * element's top edge and whatever bounds it below — the controls band when the
 * session shell provides one, the viewport otherwise. Deliberately not the
 * element's own height, which is content-driven in the stacked layout and would
 * feed straight back into the tile size it is used to compute.
 */
const useAvailableTileSpace = (deps: unknown[], bottomBoundary: HTMLElement | null) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [space, setSpace] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const width = rect.width;
      const floor = bottomBoundary?.getBoundingClientRect().top ?? window.innerHeight;
      const height = floor - rect.top - STAGE_GUTTER_PX;
      setSpace((prev) =>
        Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
          ? prev
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, bottomBoundary]);

  return [ref, space] as const;
};

interface RemoteGridTileProps {
  peerId: string;
  attachVideoRef: (id: string, el: HTMLVideoElement | null) => void;
  displayName: string;
  isActiveSpeaker: boolean;
  isPinned: boolean;
  onTogglePin: (peerId: string) => void;
  remoteMuted: boolean;
  // False until a MediaConnection actually delivers a stream for this peer. A tile
  // is created the moment the presence server announces someone, which is well
  // before (and sometimes instead of) any media arriving — without this the two
  // cases render identically as a black rectangle, and a broken link is
  // indistinguishable from a slow one.
  hasStream: boolean;
  // Explicit fitted width in px (see fitTiles). Null on phones, which fit by
  // height instead — exactly one of the two is ever set.
  tileWidth: number | null;
  /** Explicit fitted height in px (see fitPhoneTileHeight). Phones only. */
  tileHeight: number | null;
}

const RemoteGridTile = React.memo(({ peerId, attachVideoRef, displayName, isActiveSpeaker, isPinned, onTogglePin, remoteMuted, hasStream, tileWidth, tileHeight }: RemoteGridTileProps) => {
  const videoRef = useCallback(
    (el: HTMLVideoElement | null) => attachVideoRef(peerId, el),
    [peerId, attachVideoRef],
  );
  return (
    <Box sx={{
      position: "relative",
      ...galleryTileSx(tileWidth, tileHeight),
      minWidth: 0,
      bgcolor: "brand.surface2", borderRadius: 2, overflow: "hidden",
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
      {!hasStream && (
        <Box sx={{
          position: "absolute", inset: 0, display: "flex", gap: 1,
          flexDirection: "column", alignItems: "center", justifyContent: "center",
          bgcolor: "brand.surface2",
        }}>
          <CircularProgress size={22} thickness={5} sx={{ color: "text.disabled" }} />
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Connecting…
          </Typography>
        </Box>
      )}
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
  speakerDeviceId,
  noiseCancellation = true,
  voiceEnhancement = true,
  onScreenShareChange,
  role,
  onLobbyStateChange,
  isRecording = false,
  onRecordingChange,
  onRecordingReady,
  recordingResolvedTick,
  documentExitNote,
  onRosterChange,
  presentSenderRef,
  sharedEditorSenderRef,
  onSharedEditorChange,
  onRemoteDocPresented,
  onPresentDocumentRequest,
  onOpenPanel,
  panelUnreadCount = 0,
  controlsContainer,
}) => {
  const theme = useTheme();
  // Phone breakpoint from the mobile spec (≤640px), matching the CSS media queries
  // in Chat.css so the sheet, the hidden rail and this bar all switch together.
  const isPhone = useMediaQuery("(max-width:640px)");
  // Drives which share/record affordances exist at all — see canCaptureDisplay.
  const canShareDisplay = canCaptureDisplay();
  // Overflow menu for the controls the phone bar demotes. Desktop never opens it.
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  // Rotating a phone to landscape crosses 640px and unmounts the More button while
  // its menu is open, leaving the menu anchored to a detached node — it floats in
  // the top-left corner and its items now duplicate buttons visible on the bar.
  useEffect(() => {
    if (!isPhone) setMoreAnchor(null);
  }, [isPhone]);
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

  /**
   * The peer's open connections, typed. peerjs declares `Peer.connections` as `Object` — and
   * marks it deprecated — so it cannot be indexed or iterated without asserting the shape it
   * actually has. Doing that once here keeps the assertion in a single place instead of at each
   * of the four call sites that need it.
   */
  const peerConnections = (): PeerConnections =>
    (peerRef.current?.connections ?? {}) as PeerConnections;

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
  /** Presence-socket health, surfaced to the user. Distinct from `mediaLinkError`, which is
   *  the PeerJS media link — the two fail independently and mean different things. */
  const [linkState, setLinkState] = useState<PresenceLinkState>("online");
  /** Set by the presence effect so the banner's Retry can restart it from outside. */
  const retryPresenceRef = useRef<(() => void) | null>(null);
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
  const [shareMenuAnchor, setShareMenuAnchor] = useState<HTMLElement | null>(null);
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
  /** Someone else in the room is recording. Set from the presence socket, including a
   *  replay for anyone who joins mid-recording. */
  const [remoteRecording, setRemoteRecording] = useState(false);
  /** Guards the disclosure dialog so a single recording prompts once, not on every
   *  re-render — while still re-prompting if recording is stopped and started again,
   *  because that is a new recording the participant has not been told about. */
  const recordingNoticeShownRef = useRef(false);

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

  // Screen share refs
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  // Retains the pristine getUserMedia stream so its hardware tracks can be stopped on unmount.
  // The audio pipeline (RNNoise + voice enhancement) wraps this stream and only the final
  // processed stream ends up in localStreamRef — leaving the raw capture alive (LED stays on).
  const rawStreamRef = useRef<MediaStream | null>(null);
  const cameraPreviewRef = useRef<HTMLVideoElement | null>(null);
  const screenShareAudioActiveRef = useRef(false);
  /** The display stream's audio track while sharing with audio. Held so it can be stopped:
   *  only the video track was, so system-audio capture continued after the share ended. */
  const screenAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const spotlightPeerIdRef = useRef<string | null>(null);

  // Recording refs (lawyer-only full-room capture via getDisplayMedia)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingDisplayStreamRef = useRef<MediaStream | null>(null);
  const recordingAudioContextRef = useRef<AudioContext | null>(null);
  /** True once a Blob exists that nobody has downloaded yet. Tracked here, not derived
   *  from a prop, because the dangerous window is "stop recording, immediately hit Leave"
   *  — too fast for a setState round-trip through the parent to have landed. `onstop` is
   *  our own callback, so setting it there is synchronous and always accurate. */
  const hasUnsavedRecordingRef = useRef(false);
  /** Resolves the promise `finalizeRecording()` waits on, once `onstop` has produced the
   *  Blob and handed it up. */
  const recordingStopResolveRef = useRef<(() => void) | null>(null);
  /** The live audio graph feeding MediaRecorder: one source per participant, all summed
   *  into one destination. Held so peers joining or leaving mid-recording can be wired in
   *  and out without rebuilding the recorder. */
  const recordingMixRef = useRef<{
    context: AudioContext;
    destination: MediaStreamAudioDestinationNode;
    sources: Map<string, MediaStreamAudioSourceNode>;
  } | null>(null);
  // Holds the MediaStream for each remote peer so it can be re-attached when
  // video elements remount during layout switches (grid ↔ spotlight).
  const streamRegistryRef = useRef<Map<string, MediaStream>>(new Map());
  /** Pending `attachStream` retries, so unmount can cancel them instead of letting each
   *  hold a MediaStream and its closure alive. */
  const attachTimersRef = useRef<Set<number>>(new Set());
  /**
   * Peers answered before local media existed.
   *
   * Answering with an empty MediaStream creates a connection with no senders at all, so
   * nothing can be replaced into it later — those peers heard silence for the whole call.
   * They are recorded here and re-dialled once media arrives, which builds a connection
   * that actually carries tracks.
   */
  const answeredWithoutMediaRef = useRef<Set<string>>(new Set());

  /**
   * Routes one media element to the chosen output device.
   *
   * `setSinkId` is Chromium-only and rejects for a device the page has no permission for, so
   * failure is logged and ignored — the element keeps playing on the default, which is the
   * behaviour before any of this existed.
   */
  // Read through a ref so this is stable: `attachVideoRef` is a useCallback, and a new
  // identity each render would defeat its memoization.
  const speakerIdRef = useRef(speakerDeviceId);
  speakerIdRef.current = speakerDeviceId;
  const applySink = useCallback((el: HTMLMediaElement | null) => {
    const deviceId = speakerIdRef.current;
    if (!el || !deviceId) return;
    const withSink = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof withSink.setSinkId !== "function") return;
    withSink.setSinkId(deviceId).catch((e) => console.debug("[audio] setSinkId refused", e));
  }, []);
  // Render-visible mirror of streamRegistryRef's keys — see attachStream.
  const [streamedPeerIds, setStreamedPeerIds] = useState<Set<string>>(new Set());
  const spotlightContainerRef = useRef<HTMLDivElement | null>(null);

  // Quality polling
  const qualityTimerRef = useRef<number | null>(null);
  const lastPacketsRef = useRef<{ lost: number; received: number } | null>(null);

  /**
   * Sends one presence-socket message, or drops it if the socket cannot take it.
   *
   * `WebSocket.send` throws `InvalidStateError` in any state but OPEN, and twelve call sites
   * here used to send unguarded. A presence drop leaves the socket CONNECTING while the
   * reconnect runs, so anything the user clicked in that window threw out of a click handler
   * — after the component had already committed the state change, leaving the UI claiming
   * something the room never heard about.
   *
   * Dropping is right rather than queueing: these are all current-state announcements, and the
   * reconnect re-announces on open. Returns whether it went out, for callers that care.
   */
  const sendSignal = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      console.debug("[presence] dropped while socket not open", payload.type);
      return false;
    }
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (e) {
      console.warn("[presence] send failed", e);
      return false;
    }
  }, []);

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
  // PeerJS rebuild bookkeeping. `teardownRef` stops a scheduled rebuild from
  // resurrecting a peer after the effect has already torn everything down —
  // otherwise leaving the room could leave an orphan Peer connected.
  const peerRetriesRef = useRef(0);
  /** Rebuilds this session, never reset — `peerRetriesRef` is zeroed by `peer.on("open")`
   *  and so bounds only consecutive failures, not a peer server that flaps. */
  const peerRebuildTotalRef = useRef(0);
  /** Live participant count for callbacks bound once at mount. The admin join-retry interval
   *  read the render-scoped `participants`, frozen empty, so it never stopped early. */
  const participantCountRef = useRef(0);
  participantCountRef.current = Object.keys(participants).length;
  const peerRebuildTimerRef = useRef<number | null>(null);
  const teardownRef = useRef(false);
  const retryMediaLinkRef = useRef<(() => void) | null>(null);

  // Keep spotlight ref in sync for use inside ws closure.
  useEffect(() => { spotlightPeerIdRef.current = spotlightPeerId; }, [spotlightPeerId]);

  // `spotlightPeerId` is set only by screen sharing — pinning has its own `pinnedPeerId` —
  // so it is the one source of truth for "a screen share is on the stage", local or remote.
  //
  // This was reported from startScreenShare/stopScreenShare instead, which told the parent
  // about the local user's own share and nothing else. A viewer's stage therefore never
  // rebalanced for someone else's screen: with a document also presented, the incoming
  // share was squeezed into a third of the stage while the document kept two thirds.
  //
  // Held in a ref because the parent passes an inline arrow, so depending on the prop
  // itself would re-run this on every render.
  const onScreenShareChangeRef = useRef(onScreenShareChange);
  useEffect(() => { onScreenShareChangeRef.current = onScreenShareChange; });
  useEffect(() => {
    onScreenShareChangeRef.current?.(spotlightPeerId !== null);
  }, [spotlightPeerId]);
  // Unmount only — a cleanup on the effect above would emit a transient `false` on every
  // spotlight change. Without this the parent's `isScreenSharing` stayed true across a
  // recovery remount, and `resolveStageSizing` split the stage for a share that had ended.
  useEffect(() => () => onScreenShareChangeRef.current?.(false), []);

  // Re-route already-playing tiles when the choice changes, so switching headsets mid-call
  // works without rejoining. Attach-time application only covers peers who arrive after.
  useEffect(() => {
    Object.values(videoRefs.current ?? {}).forEach((el) => applySink(el));
  }, [speakerDeviceId, applySink, videoRefs]);

  // The parent saved or discarded the recording; nothing left to warn about on exit.
  useEffect(() => {
    hasUnsavedRecordingRef.current = false;
  }, [recordingResolvedTick]);

  /**
   * Disclose an in-progress recording to everyone who is not the one recording.
   *
   * A passive chip alone is too easy to miss for something this consequential — a client
   * should not discover afterwards that a privileged consultation was recorded. This is
   * deliberately a notice, not a veto: the lawyer's record-keeping is theirs to decide,
   * but the client gets told plainly and can leave. `showConfirm`'s cancel path is that
   * exit, which is why the wording names it.
   */
  useEffect(() => {
    if (!remoteRecording) {
      recordingNoticeShownRef.current = false;
      return;
    }
    if (recordingNoticeShownRef.current) return;
    recordingNoticeShownRef.current = true;

    void (async () => {
      const stay = await showConfirm(
        "This session is being recorded",
        "The other participant has started recording this consultation, including video, audio and anything shown on screen. You can stay, or leave the call now.",
        "Stay in the call",
        "Leave call",
      );
      if (!stay) onEndCall();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteRecording]);

  // Stop recording if role changes away from admin
  useEffect(() => {
    if (role !== "admin" && isRecording) {
      stopRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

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
  // Originally ported from the Admin/VideoConference.tsx copy of this component, which was
  // deleted 2026-09-07 once it had no importers left.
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
      const allConns = Object.values(peerConnections()).flat();
      // `peerConnection`, not `_pc`: the private `_pc` exists only in peerjs's
      // legacy UMD build, and Vite resolves the package via `module` ->
      // dist/bundler.mjs, where it does not exist at all. So this was always
      // undefined, the guard below always tripped, and the quality dot reported
      // "good" for any connected peer without ever measuring packet loss.
      // Matches how replaceVideoTrackInPeers already reads it below.
      const pc: RTCPeerConnection | undefined = allConns[0]?.peerConnection;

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

  // Both assign from one decision rather than flipping each track against its own value:
  // per-track `!t.enabled` drifts out of step with the indicator as soon as the tracks
  // disagree, which they do whenever a track is added after the toggle (re-acquire, DSP swap).
  const toggleMute = () => {
    const muted = !isMuted;
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    // While sharing with audio the mic is not the track peers receive, so muting only the
    // mic left the button doing nothing audible to anyone.
    if (screenAudioTrackRef.current) screenAudioTrackRef.current.enabled = !muted;
    setIsMuted(muted);
  };

  const toggleCamera = () => {
    const off = !isCameraOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = !off; });
    setIsCameraOff(off);
  };

  /**
   * Swaps one media kind across every peer connection.
   *
   * The sender is found by its transceiver's declared kind, not by `sender.track.kind`. That
   * was a one-way door: `replaceTrack(null)` leaves `sender.track` null, so the next lookup
   * matched nothing and the sender could never be refilled — stopping a screen share with no
   * microphone silenced the user to every peer for the rest of the session.
   *
   * A transceiver's `mid` is fixed at negotiation, so this identifies the same m-line whether
   * it currently carries a track or not.
   */
  const replaceTrackInPeers = (kind: "audio" | "video", track: MediaStreamTrack | null) => {
    Object.values(peerConnections()).forEach((conns) => {
      conns.forEach((conn) => {
        const pc: RTCPeerConnection | undefined = conn.peerConnection;
        if (!pc) return;
        const transceiver = pc
          .getTransceivers()
          .find((t) => (t.sender.track?.kind ?? t.receiver.track?.kind) === kind);
        const sender = transceiver?.sender ?? pc.getSenders().find((s) => s.track?.kind === kind);
        if (!sender) return;
        // Surfaced, not swallowed: a failed swap leaves this peer seeing the wrong thing while
        // the UI says otherwise, which is exactly what needs to be visible.
        sender.replaceTrack(track).catch((e) => {
          console.error(`[media] ${kind} track swap failed for a peer`, e);
          setMediaLinkError(
            `Could not switch your ${kind} for everyone — some participants may still see the previous source. Use Retry.`,
          );
        });
      });
    });
  };

  const replaceVideoTrackInPeers = (track: MediaStreamTrack | null) =>
    replaceTrackInPeers("video", track);

  const replaceAudioTrackInPeers = (track: MediaStreamTrack | null) =>
    replaceTrackInPeers("audio", track);

  const startScreenShare = async (withAudio: boolean) => {
    if (!canCaptureDisplay()) {
      showAlert("This browser cannot share a screen. Present a document instead.", "warning");
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: withAudio });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenTrackRef.current = screenTrack;
      cameraStreamRef.current = localStreamRef.current;

      replaceVideoTrackInPeers(screenTrack);

      const screenAudioTrack = withAudio ? displayStream.getAudioTracks()[0] : undefined;
      if (screenAudioTrack) {
        replaceAudioTrackInPeers(screenAudioTrack);
        screenAudioTrackRef.current = screenAudioTrack;
        // Carry the current mute state onto the track that is now actually being sent,
        // or sharing would un-mute the user without them touching anything.
        screenAudioTrack.enabled = !isMuted;
        screenShareAudioActiveRef.current = true;
      }

      setIsSharingScreen(true);
      setSpotlightPeerId(openPeerIdRef.current);
      setShowSharePreview(true);

      sendSignal({
        type: "screen-share-start",
        room,
        from: openPeerIdRef.current,
        displayName,
      });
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
    const screenTrack = screenTrackRef.current;
    screenTrackRef.current = null;

    // Replace before stopping, and replace unconditionally.
    //
    // Stopping first left every sender holding an ended track for the duration of the async
    // `replaceTrack`, which receivers render as a freeze. Worse, the swap used to be skipped
    // when there was no camera to go back to — so senders kept the *stopped* screen track and
    // the last frame of a shared document stayed frozen on every participant's tile for the
    // rest of the call, while this client's UI reported "not sharing". Passing null instead
    // ends the video properly; peers show the camera-off state, which is the truth.
    replaceVideoTrackInPeers(localStreamRef.current?.getVideoTracks()[0] ?? null);

    if (screenShareAudioActiveRef.current) {
      replaceAudioTrackInPeers(localStreamRef.current?.getAudioTracks()[0] ?? null);
      screenShareAudioActiveRef.current = false;
      screenAudioTrackRef.current?.stop();
      screenAudioTrackRef.current = null;
    }

    screenTrack?.stop();

    cameraStreamRef.current = null;
    setIsSharingScreen(false);
    setSpotlightPeerId(null);

    sendSignal({
      type: "screen-share-stop",
      room,
      from: openPeerIdRef.current,
    });
  };

  /** Key for the local mic inside the recording mix, namespaced away from peer ids. */
  const LOCAL_MIX_KEY = "__local__";

  /**
   * Wires one remote participant's audio into the recording.
   *
   * Safe to call for a peer already in the mix (no-op) and for one with no live audio
   * track. The same `createMediaStreamSource` on a remote stream already drives the
   * speaking indicator (`attachSpeakerAnalyser`), so this path is proven.
   */
  const addPeerToRecordingMix = (peerId: string, stream: MediaStream) => {
    const mix = recordingMixRef.current;
    if (!mix) return;
    // Replace rather than skip when the peer is already in the mix. A peer that drops and
    // re-dials mid-recording arrives with a NEW MediaStream; keeping the old source would
    // hold a dead track and silently drop their voice for the rest of the recording —
    // exactly the failure this mix was built to prevent, one level down.
    removePeerFromRecordingMix(peerId);
    if (!stream.getAudioTracks().some((t) => t.readyState === "live")) return;
    try {
      const source = mix.context.createMediaStreamSource(stream);
      source.connect(mix.destination);
      mix.sources.set(peerId, source);
    } catch (e) {
      // Non-fatal: one participant missing from the recording beats losing the recording.
      console.warn("[recording] could not add peer audio", peerId, e);
    }
  };

  /**
   * Re-points the recording at the CURRENT local mic.
   *
   * `localStreamRef.current` is not stable for the life of a call: the acquisition effect
   * rebuilds it (recovery retry, device change, audio-only fallback) and stops the tracks
   * it replaces. A mix that captured the old track at recording start would then hold a
   * dead one — the lawyer's own voice silently vanishing from the recording partway
   * through, which is worse than not recording at all.
   *
   * INVARIANT: call this after every assignment to `localStreamRef.current` while a
   * recording may be in progress. It is a no-op when nothing is recording.
   */
  const refreshLocalRecordingSource = () => {
    const mix = recordingMixRef.current;
    if (!mix) return;

    const existing = mix.sources.get(LOCAL_MIX_KEY);
    if (existing) {
      try { existing.disconnect(); } catch { /* already disconnected */ }
      mix.sources.delete(LOCAL_MIX_KEY);
    }

    const tracks = localStreamRef.current?.getAudioTracks() ?? [];
    if (!tracks.some((t) => t.readyState === "live")) return;
    try {
      const source = mix.context.createMediaStreamSource(new MediaStream(tracks));
      source.connect(mix.destination);
      mix.sources.set(LOCAL_MIX_KEY, source);
    } catch (e) {
      console.warn("[recording] could not attach local mic", e);
    }
  };

  /** Removes a participant from the recording when they leave, so the graph does not
   *  retain a dead source for the rest of the session. */
  const removePeerFromRecordingMix = (peerId: string) => {
    const mix = recordingMixRef.current;
    const source = mix?.sources.get(peerId);
    if (!mix || !source) return;
    try { source.disconnect(); } catch { /* already disconnected */ }
    mix.sources.delete(peerId);
  };

  const startRecording = async () => {
    // Recording is screen capture of the room, so it inherits getDisplayMedia's
    // desktop-only support. The button is hidden where this is false; this catches
    // any other caller.
    if (!canCaptureDisplay()) {
      showAlert("This browser cannot record — recording needs a desktop browser.", "warning");
      return;
    }
    try {
      onRecordingReady?.(null);
      recordingChunksRef.current = [];
      hasUnsavedRecordingRef.current = false;

      // Video only. Audio is mixed explicitly below from the peer connections instead of
      // being taken from tab capture, because tab audio is what the page is *playing* —
      // i.e. the remote participants' voices coming out of the <video> elements. Capturing
      // both would record every remote voice twice, a beat apart, which is worse than the
      // bug it replaces.
      //
      // `preferCurrentTab` is Chromium-only and absent from the DOM typings; on Firefox and
      // Safari it is ignored and the user picks the tab from the normal source picker.
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
        preferCurrentTab: true,
      } as DisplayMediaStreamOptions & { preferCurrentTab?: boolean });
      recordingDisplayStreamRef.current = displayStream;

      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioCtx();
      recordingAudioContextRef.current = audioContext;

      const destination = audioContext.createMediaStreamDestination();
      const videoTrack = displayStream.getVideoTracks()[0];
      recordingMixRef.current = { context: audioContext, destination, sources: new Map() };

      // Local mic. A muted mic is a *disabled* track, which feeds silence rather than
      // disappearing, so a muted stretch records as silence — which is what a reviewer
      // needs to see. Goes through the same helper the re-acquisition path uses, so there
      // is one definition of how the mic joins the mix.
      refreshLocalRecordingSource();

      // Every remote participant already in the room. Peers arriving or leaving mid-recording
      // are handled by addPeerToRecordingMix / removePeerFromRecordingMix.
      streamRegistryRef.current.forEach((stream, peerId) => {
        addPeerToRecordingMix(peerId, stream);
      });

      if (recordingMixRef.current.sources.size === 0) {
        showAlert("No audio source available — recording video only.", "warning");
      }

      const combinedStream = new MediaStream([
        videoTrack,
        ...destination.stream.getAudioTracks(),
      ]);

      const mimeTypes = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ];
      let selectedMimeType = "";
      for (const mime of mimeTypes) {
        if (MediaRecorder.isTypeSupported(mime)) {
          selectedMimeType = mime;
          break;
        }
      }

      if (!selectedMimeType) {
        showAlert("MediaRecorder not supported in this browser.", "danger");
        displayStream.getTracks().forEach((t) => t.stop());
        audioContext.close();
        return;
      }

      const recorder = new MediaRecorder(combinedStream, { mimeType: selectedMimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordingChunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(recordingChunksRef.current, { type: selectedMimeType });
        recordingChunksRef.current = [];
        // A zero-length blob means nothing was captured; don't claim there is a recording
        // to save, or leaving would warn about a file that doesn't exist.
        hasUnsavedRecordingRef.current = blob.size > 0;
        onRecordingReady?.(blob);
        mediaRecorderRef.current = null;
        recordingStopResolveRef.current?.();
        recordingStopResolveRef.current = null;
      };

      recorder.onerror = (e) => {
        showAlert(`Recording error: ${e.error}`, "danger");
        stopRecording();
      };

      recorder.start(1000);
      onRecordingChange?.(true);
      logSessionEvent(room, "session.recording_started");
      // Tell the room. Cooperative by nature — a modified client could record silently and
      // nothing can stop screen capture anyway — so this is disclosure, never a guarantee.
      sendSignal({
        type: "recording-start",
        room,
        from: openPeerIdRef.current,
      });

      displayStream.getVideoTracks()[0].onended = stopRecording;
    } catch (err: unknown) {
      if (err instanceof Error && err.name !== "NotAllowedError") {
        showAlert("Failed to start recording. Check browser permissions.", "warning");
      }
    }
  };

  /**
   * Stops an in-progress recording and waits for the Blob to actually materialise.
   *
   * `MediaRecorder.stop()` is asynchronous — `onstop` fires on a later tick. Leaving the
   * room navigates away and unmounts everything, so without this await the recording is
   * destroyed somewhere between the click and the Blob existing. Resolves immediately when
   * nothing is recording.
   */
  const finalizeRecording = (): Promise<void> => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return Promise.resolve();
    return new Promise<void>((resolve) => {
      // Bounded: if onstop never fires we must not wedge the leave button forever.
      const timer = window.setTimeout(resolve, 3000);
      recordingStopResolveRef.current = () => {
        window.clearTimeout(timer);
        resolve();
      };
      stopRecording();
    });
  };

  /**
   * Every exit from the room goes through here so an unsaved recording can never be
   * silently discarded by navigation. Finalises first, then folds a warning into the
   * existing confirmation rather than stacking a second dialog on top of it.
   */
  const confirmExit = async (title: string, body: string, confirmLabel: string) => {
    await finalizeRecording();
    const warning = hasUnsavedRecordingRef.current
      ? " You have a recording that has not been downloaded yet — leaving discards it, and it cannot be recovered."
      : "";
    // Composed in the parent, which is where the document list is. Empty for the room's own
    // lawyer and for an empty room, so this adds nothing when there is nothing to lose.
    return showConfirm(title, `${body}${warning}${documentExitNote ?? ""}`, confirmLabel, "Cancel");
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
      // Logged here rather than in `onstop` so a teardown that never fires onstop still
      // leaves a record that recording ended.
      logSessionEvent(room, "session.recording_stopped");
      sendSignal({
        type: "recording-stop",
        room,
        from: openPeerIdRef.current,
      });
    }

    recordingDisplayStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordingDisplayStreamRef.current = null;

    // Release every source node before closing the context, so a peer that churned during
    // the recording cannot keep a node alive past it.
    if (recordingMixRef.current) {
      recordingMixRef.current.sources.forEach((source) => {
        try { source.disconnect(); } catch { /* already disconnected */ }
      });
      recordingMixRef.current = null;
    }

    if (recordingAudioContextRef.current) {
      recordingAudioContextRef.current.close();
      recordingAudioContextRef.current = null;
    }

    onRecordingChange?.(false);
  };

  // Published through the same presence socket as raise-hand. Late joiners do
  // not receive the current document (no replay), matching raise-hand's limits.
  useEffect(() => {
    if (!presentSenderRef) return;
    presentSenderRef.current = (doc: PresentedDoc | null) => {
      sendSignal(
        doc
          ? { type: "present-doc", room, from: openPeerIdRef.current, doc }
          : { type: "stop-present-doc", room, from: openPeerIdRef.current }
      );
    };
    return () => { presentSenderRef.current = null; };
  }, [presentSenderRef, room, sendSignal]);

  // Same presence socket as present-doc, so opening the editor is room state rather
  // than one participant's local view.
  useEffect(() => {
    if (!sharedEditorSenderRef) return;
    sharedEditorSenderRef.current = (open: boolean) => {
      sendSignal({
        type: open ? "editor-open" : "editor-close",
        room,
        from: openPeerIdRef.current,
      });
    };
    return () => { sharedEditorSenderRef.current = null; };
  }, [sharedEditorSenderRef, room, sendSignal]);

  const toggleRaiseHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    sendSignal({
      type: next ? "raise-hand" : "lower-hand",
      room,
      from: openPeerIdRef.current,
    });
  };

  const admitPeer = (peerId: string) => {
    sendSignal({ type: "admit", room, to: peerId });
    setKnockRequests((prev) => prev.filter((r) => r.peerId !== peerId));
  };

  const denyPeer = (peerId: string) => {
    sendSignal({ type: "deny", room, to: peerId });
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
      // Closed once the tones have finished. Nothing closed it before, and browsers cap
      // concurrent AudioContexts (~6 in Chrome) — so after a handful of knocks the
      // constructor started throwing and the host's doorbell went silent for the session.
      window.setTimeout(() => { ctx.close().catch(() => {}); }, 1200);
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

  // A MediaConnection sitting in peer.connections is not proof of a working link:
  // peerjs keeps the entry until it is explicitly closed, so a peer whose socket
  // died leaves a corpse behind. Treating that corpse as "already connected" is
  // what left a remote tile permanently black — the presence server re-announced
  // the peer (new-user), but the dedupe below skipped the re-dial. Reap the dead
  // ones and report whether any usable connection remains.
  const DEAD_ICE_STATES = ["failed", "closed", "disconnected"];
  const hasLiveConnectionTo = (peerId: string): boolean => {
    const existing: MediaConnection[] = peerConnections()[peerId] ?? [];
    let live = false;
    for (const conn of existing) {
      const pc = conn.peerConnection;
      // Judge only on the RTCPeerConnection's own state. `conn.open` is NOT a
      // liveness signal: an incoming call stays open === false until we answer
      // it, and answering can take up to 6s while waitForLocalStream polls for
      // the camera. Reaping on `open` therefore closed pending inbound calls,
      // and the pending answer() then threw on a dead connection.
      const dead =
        !!pc &&
        (DEAD_ICE_STATES.includes(pc.connectionState) ||
          DEAD_ICE_STATES.includes(pc.iceConnectionState));
      if (!dead) live = true;
      else {
        // Drop its listeners first: the close handler removes the peer from the
        // roster and tile list, which is right for a departure but wrong here —
        // we are discarding a corpse and re-dialing the same person immediately.
        conn.removeAllListeners?.();
        conn.close();
      }
    }
    return live;
  };

  const callPeerIfReady = (peerId: string, stream: MediaStream) => {
    if (!peerRef.current || !peerReadyRef.current) { pendingPeerIdsRef.current.add(peerId); return; }
    if (hasLiveConnectionTo(peerId)) return;

    const callStream = screenTrackRef.current
      ? new MediaStream([screenTrackRef.current, ...stream.getAudioTracks()])
      : stream;
    const call = peerRef.current.call(peerId, callStream);
    call.on("stream", (remoteStream: MediaStream) => {
      attachStream(peerId, remoteStream);
    });
    call.on("error", (err: Error) => console.error("🛑 outgoing call err", err));
    call.on("close", () => {
      // Detached here too, not just on `user-left`: a media connection can die without a
      // departure, and the analyser then stayed wired to a dead stream while the 100 ms
      // poller kept reading it.
      removeSpeakerAnalyser(peerId);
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
    stopAllLocalMediaTracks();
    clearParticipants();
    // peers/remotePeerIds live in the same Zustand store, not component state, so
    // they survive a remount (e.g. SessionPage's key={sessionRetryKey} retry) unless
    // explicitly cleared here too. Left alone, a stale peer id from the previous
    // connection sits in remotePeerIds — the [...ids, newId] dedup only catches an
    // exact id match, never a reconnect that gets a fresh PeerJS id for the same
    // person — and renders as a second, ghost tile alongside the real one.
    setRemotePeerIds([]);
    setPeers({});
    intentionalCloseRef.current = false;
    presenceReconnectAttemptsRef.current = 0;
    teardownRef.current = false;
    peerRetriesRef.current = 0;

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
        // The host is never turned away from their own room. Acting on this as
        // admin set lobbyState "full", which fails the render gate below and
        // unmounts the entire session UI — video AND the control bar — while
        // SessionPage shows no lobby overlay for admins, so the lawyer was left
        // with a blank room and no explanation. Only ever a server-side
        // occupancy bug when it reaches a host, so log it rather than act on it.
        if (role === "admin") {
          console.warn("[presence] ignoring room-full addressed to the host");
          return;
        }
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
        // The snapshot is the only authoritative roster we get, but it used to feed
        // participants alone — so anyone it named whose `new-user` we missed (or who
        // arrived while our peer was down) got a roster row and no tile at all. Dial
        // them the same way new-user does; callPeerIfReady parks them if we aren't
        // ready yet, and no-ops when a live connection already exists.
        // Prune as well as add. `participants` is rebuilt from the snapshot above, but this
        // list was only ever unioned into — so a peer whose `user-left` we missed kept a
        // tile stuck on "Connecting…" while the People list correctly showed them gone.
        const snapshotIds = new Set(Object.keys(snapshot).filter((id) => id !== openPeerIdRef.current));
        setRemotePeerIds((ids) => ids.filter((id) => snapshotIds.has(id)));
        Object.keys(snapshot).forEach((peerId) => {
          if (peerId === openPeerIdRef.current) return;
          setRemotePeerIds((ids) => Array.from(new Set([...ids, peerId])));
          const stream = localStreamRef.current;
          if (!stream || !peerReadyRef.current) { pendingPeerIdsRef.current.add(peerId); return; }
          callPeerIfReady(peerId, stream);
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

      if (type === "editor-open" && from && from !== openPeerIdRef.current) {
        onSharedEditorChange?.(true);
        return;
      }

      if (type === "editor-close" && from && from !== openPeerIdRef.current) {
        onSharedEditorChange?.(false);
        return;
      }

      if (type === "recording-start" && from && from !== openPeerIdRef.current) {
        setRemoteRecording(true);
        return;
      }

      if (type === "recording-stop" && from && from !== openPeerIdRef.current) {
        setRemoteRecording(false);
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
        removePeerFromRecordingMix(from);
        streamRegistryRef.current.delete(from);
        setStreamedPeerIds((prev) => {
          if (!prev.has(from)) return prev;
          const next = new Set(prev); next.delete(from); return next;
        });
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
        sendSignal({
          type: "screen-share-start",
          room,
          from: openPeerIdRef.current,
          displayName,
        });
      }
    };

    const MAX_PRESENCE_RECONNECT_ATTEMPTS = 5;

    /**
     * Decides whether repeated presence-socket failures mean "server down" or "your
     * credentials were rejected", and sets the lobby state accordingly.
     *
     * `apiClient` transparently refreshes once on a 401, so a 401 reaching us here means
     * the refresh cookie is dead too — genuinely signed out, not a transient blip.
     */
    async function classifyPresenceFailure() {
      try {
        await api.get(`/api/rooms/${room}/access`);
        // Reachable and authenticated: the socket layer itself is the problem.
        setLobbyState("unreachable");
      } catch (err) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        setLobbyState(status === 401 || status === 403 ? "unauthorized" : "unreachable");
      }
    }

    const scheduleReconnect = () => {
      if (intentionalCloseRef.current) return;
      if (presenceReconnectAttemptsRef.current >= MAX_PRESENCE_RECONNECT_ATTEMPTS) {
        // Backoff caps at 8s, so the five attempts are spent inside ~25 seconds. Anyone
        // already in the room was then left here silently and permanently: nothing retried
        // unless the tab was backgrounded and refocused. Say so, and offer the retry — the
        // `online` listener below also restarts this on its own when the network returns.
        setLinkState("lost");
        if (lobbyStateRef.current === "joining") {
          // The socket now requires a token, so "gave up connecting" has two very
          // different causes that the browser cannot tell apart — a failed WebSocket
          // upgrade exposes no HTTP status. Ask the policy endpoint over plain HTTP,
          // where the status *is* readable, so an expired session stops presenting
          // itself as a server outage with a Retry button that can never work.
          void classifyPresenceFailure();
        }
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
      // Token read here rather than closed over: this function is re-invoked by the
      // reconnect timer, and access tokens live ~5 minutes, so a captured one is stale by
      // the second attempt. Matches chatSocket.ts, which reads it per connect for the same
      // reason.
      const token = useTokenState.getState().accessToken ?? "";
      const ws = new WebSocket(
        `${PRESENCE_WS_URL}/ws/${room}?token=${encodeURIComponent(token)}`,
      );
      socketRef.current = ws;

      ws.onopen = () => {
        wsReadyRef.current = true;
        presenceReconnectAttemptsRef.current = 0;
        setLinkState("online");
        if (role === "admin") {
          trySendJoin();
          if (joinRetryTimerRef.current) window.clearInterval(joinRetryTimerRef.current);
          joinRetryCountRef.current = 0;
          joinRetryTimerRef.current = window.setInterval(() => {
            if (participantCountRef.current > 1 || joinRetryCountRef.current >= 5) {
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
        if (intentionalCloseRef.current) return;
        setLinkState(stateAfterDrop(navigator.onLine));
        scheduleReconnect();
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

    /**
     * Restart the attempt budget the moment the network comes back.
     *
     * Without this a drop longer than the backoff window (~25s) was terminal for a
     * foregrounded tab: the five attempts burned through while there was no network to
     * connect to, and nothing reset them afterwards. The browser knows exactly when to try
     * again, so retrying then costs one attempt instead of wasting all five.
     */
    const retryPresenceNow = () => {
      presenceReconnectAttemptsRef.current = 0;
      setLinkState("reconnecting");
      const current = socketRef.current;
      if (!current || current.readyState === WebSocket.CLOSED || current.readyState === WebSocket.CLOSING) {
        connectPresenceRef.current?.();
      }
    };
    retryPresenceRef.current = retryPresenceNow;
    const onOffline = () => setLinkState("offline");
    window.addEventListener("online", retryPresenceNow);
    window.addEventListener("offline", onOffline);

    // Logged once per Peer so a report of the banner below identifies its own
    // cause: nearly every signaling failure here is the peer server being down or
    // addressed wrongly, and the resolved host/port/secure triple settles that
    // immediately (VITE_WS_URL_PEER is easy to point at the wrong scheme or host).
    console.info("🔗 PeerJS signaling target", { ...PEER_CONFIG });


    const MAX_PEER_REBUILDS = 3;
    // Generous against a genuinely flaky network, but finite: each rebuild mints a new peer
    // id, so an unbounded loop also churns roster entries.
    const MAX_PEER_REBUILDS_PER_SESSION = 12;
    // createPeer and rebuildPeer are mutually recursive — a peer's error handler
    // triggers a rebuild, and a rebuild creates a peer — so both are function
    // declarations, which hoist, rather than const arrows that would not.

    // The whole Peer, rebuildable. PeerJS destroys a peer outright when signaling
    // fails before it ever opened (_abort -> destroy when _lastServerId is null),
    // and a destroyed peer can never be revived — reconnect() throws on it. So a
    // single bad moment used to strand the room permanently: peerReadyRef stayed
    // false, every participant parked in pendingPeerIdsRef, and no code path
    // anywhere built a replacement. Now failure means a fresh Peer with a fresh id.
    function createPeer() {
      const myPeerId = uuidv4();
      setLocalPeerId(myPeerId);
      openPeerIdRef.current = myPeerId;
      upsertParticipant(myPeerId, displayName || "Participant");
      // Re-announced per rebuild: peerId is ephemeral, npub is the stable identity
      // main keys pairwise MLS chat lines on, so a fresh peer must re-assert it.
      upsertParticipantNpub(myPeerId, npubRef.current);

      const peer = new Peer(myPeerId, { ...PEER_CONFIG, debug: 0 });
      peerRef.current = peer;

      peer.on("open", (id) => {
        if (id !== myPeerId) console.warn("⚠️ PeerJS id mismatch", { expected: myPeerId, actual: id });
        peerReadyRef.current = true;
        peerRetriesRef.current = 0;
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
        const type = err.type ?? "unknown";
        // `network` is the recoverable one: peerjs only disconnects, keeping
        // _lastServerId, so the `disconnected` handler's reconnect() genuinely
        // restores this same peer and re-emits "open". Everything else here is
        // terminal for this Peer object — either it was destroyed outright (any
        // abort before the first open) or its id is now burnt on the server
        // (unavailable-id), which reconnecting with the same id cannot fix.
        if (type === "network") {
          peerReadyRef.current = false;
          setMediaLinkError(`Video connection interrupted (${type}) — reconnecting…`);
          return;
        }
        if (["server-error", "socket-error", "socket-closed", "unavailable-id"].includes(type)) {
          peerReadyRef.current = false;
          rebuildPeer(type);
        }
      });
      peer.on("disconnected", () => {
        peerReadyRef.current = false;
        // PeerJS's own signaling reconnect — distinct from our presence-socket
        // reconnect above. Both guards are load-bearing: destroy() emits
        // "disconnected" on its way out (before setting _destroyed), and
        // reconnect() throws rather than no-oping once a peer is destroyed.
        if (peer.destroyed || teardownRef.current) return;
        try {
          peer.reconnect();
        } catch (e) {
          console.warn("⚠️ PeerJS reconnect refused, rebuilding", e);
          rebuildPeer("reconnect-refused");
        }
      });
      peer.on("close", () => { peerReadyRef.current = false; });

      peer.on("call", (call) => {
      const cleanupCall = () => {
        removePeerFromRecordingMix(call.peer);
        setRemotePeerIds((ids) => ids.filter((id) => id !== call.peer));
        setPeers((prev) => { const next = { ...prev }; delete next[call.peer]; return next; });
        removeParticipant(call.peer);
        pendingPeerIdsRef.current.delete(call.peer);
      };
      call.on("close", cleanupCall);
      call.on("error", (err) => console.error("🛑 incoming call err", err));

      let waitAttempts = 0;
      const answered = (fn: () => void) => {
        // peerjs throws (reading 'startConnection' of null) when answer() lands on
        // a connection that was torn down while we waited for the camera.
        try { fn(); } catch (e) { console.warn("⚠️ could not answer call, peer gone", e); }
      };
      const waitForLocalStream = () => {
        const localStream = localStreamRef?.current;
        if (localStream) {
          answered(() => call.answer(
            screenTrackRef.current
              ? new MediaStream([screenTrackRef.current, ...localStream.getAudioTracks()])
              : localStream
          ));
          call.on("stream", (remoteStream: MediaStream) => { attachStream(call.peer, remoteStream); });
          setPeers((prev) => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds((ids) => Array.from(new Set([...ids, call.peer])));
        } else if (waitAttempts < 30) {
          waitAttempts++;
          setTimeout(waitForLocalStream, 200);
        } else {
          // Camera unavailable — answer without local stream so we can still receive remote
          // video. Note this leaves the connection with no senders of our own, so it cannot
          // be repaired in place; record the peer and re-dial once media arrives.
          if (!screenTrackRef.current) answeredWithoutMediaRef.current.add(call.peer);
          answered(() => call.answer(screenTrackRef.current ? new MediaStream([screenTrackRef.current]) : new MediaStream()));
          call.on("stream", (remoteStream: MediaStream) => { attachStream(call.peer, remoteStream); });
          setPeers((prev) => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds((ids) => Array.from(new Set([...ids, call.peer])));
        }
      };
      waitForLocalStream();
      });
    }

    /**
     * Replace a dead Peer with a new one.
     *
     * Two bounds, because `peerRetriesRef` is reset by `peer.on("open")` and so only ever
     * counted *consecutive* failures — a peer server that accepts a socket and then drops it
     * rebuilt forever, minting a fresh id every time. `peerRebuildTotalRef` never resets, so
     * the session has a real ceiling.
     *
     * The abandoned id is announced rather than left to the presence server's liveness reap.
     * That reap skips ids whose socket is still connected, and on an in-place rebuild it is —
     * the old comment here assumed a full rejoin, where the socket drops too.
     */
    function rebuildPeer(reason: string) {
      if (teardownRef.current) return;
      if (
        peerRetriesRef.current >= MAX_PEER_REBUILDS ||
        peerRebuildTotalRef.current >= MAX_PEER_REBUILDS_PER_SESSION
      ) {
        setMediaLinkError(
          `Video connection unavailable (${reason}) — reconnecting failed ${MAX_PEER_REBUILDS} times. Use Retry, or rejoin the session.`
        );
        return;
      }
      const attempt = (peerRetriesRef.current += 1);
      peerRebuildTotalRef.current += 1;
      const delay = 1000 * 2 ** (attempt - 1);
      setMediaLinkError(
        `Video connection unavailable (${reason}) — retrying (${attempt}/${MAX_PEER_REBUILDS})…`
      );
      const abandoned = openPeerIdRef.current;
      if (abandoned) sendSignal({ type: "peer-replaced", room, oldPeerId: abandoned });
      try { peerRef.current?.destroy(); } catch (e) { console.debug("peer already destroyed", e); }
      peerRef.current = null;
      window.clearTimeout(peerRebuildTimerRef.current ?? undefined);
      peerRebuildTimerRef.current = window.setTimeout(() => {
        if (teardownRef.current) return;
        createPeer();
      }, delay);
    }
    // Exposed so the banner's Retry button can force an immediate attempt.
    retryMediaLinkRef.current = () => {
      peerRetriesRef.current = 0;
      window.clearTimeout(peerRebuildTimerRef.current ?? undefined);
      try { peerRef.current?.destroy(); } catch (e) { console.debug("peer already destroyed", e); }
      peerRef.current = null;
      setMediaLinkError("Reconnecting video…");
      createPeer();
    };

    createPeer();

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
          // The line above just stopped the tracks an in-progress recording may be holding.
          // See refreshLocalRecordingSource's INVARIANT — any future code that reassigns
          // localStreamRef (e.g. rebuilding the audio pipeline mid-call) must call this too.
          refreshLocalRecordingSource();
          setLocalStreamReady(true);

          // Repair anyone answered before media existed. Their connection carries no senders
          // of ours, so replacing a track into it is impossible — the call has to be rebuilt.
          // Closing first avoids two live connections to the same peer.
          if (answeredWithoutMediaRef.current.size > 0) {
            const toRepair = [...answeredWithoutMediaRef.current];
            answeredWithoutMediaRef.current.clear();
            toRepair.forEach((peerId) => {
              (peerConnections()[peerId] ?? []).forEach((conn) => {
                // Drop listeners first, or the close handler strips the peer from the roster
                // — right for a departure, wrong when re-dialling the same person.
                conn.removeAllListeners?.();
                try { conn.close(); } catch { /* already gone */ }
              });
              callPeerIfReady(peerId, stream);
            });
          }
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
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", retryPresenceNow);
      window.removeEventListener("offline", onOffline);
      retryPresenceRef.current = null;
      connectPresenceRef.current = null;
      intentionalCloseRef.current = true;
      // Before destroying the peer: destroy() emits "disconnected", and without
      // this flag that handler would try to reconnect (or schedule a rebuild) on
      // the way out, leaving an orphan Peer behind after the user left the room.
      teardownRef.current = true;
      retryMediaLinkRef.current = null;
      attachTimersRef.current.forEach((t) => window.clearTimeout(t));
      attachTimersRef.current.clear();
      if (peerRebuildTimerRef.current) { window.clearTimeout(peerRebuildTimerRef.current); peerRebuildTimerRef.current = null; }
      peerRetriesRef.current = 0;
      screenTrackRef.current?.stop(); screenTrackRef.current = null;
      screenAudioTrackRef.current?.stop(); screenAudioTrackRef.current = null;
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

      // Recording cleanup
      if (mediaRecorderRef.current?.state !== "inactive") {
        mediaRecorderRef.current?.stop();
      }
      recordingDisplayStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordingDisplayStreamRef.current = null;
      recordingAudioContextRef.current?.close();
      recordingAudioContextRef.current = null;
      mediaRecorderRef.current = null;
      recordingChunksRef.current = [];
    };
    // acquireNonce/audioOnlyMode/noMediaMode are bumped by recovery handlers below to retrigger the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, acquireNonce, audioOnlyMode, noMediaMode]);

  // RecoveryFallback handlers — trigger a fresh acquisition cycle.
  const handleRecoveryRetry = () => {
    setShowRecoveryFallback(false);
    setCameraError(null);
    setIsCameraLoading(true);
    // Clears audio-only: without this, "Retry" after choosing audio-only re-ran acquisition
    // with video constraint false, so video could never come back without rejoining.
    setAudioOnlyMode(false);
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
    if (existing) { try { existing.ctx.close(); } catch { /* already closed */ } speakerAnalysersRef.current.delete(peerId); }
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
    if (entry) { try { entry.ctx.close(); } catch { /* already closed */ } speakerAnalysersRef.current.delete(peerId); }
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
      for (const { ctx } of speakerAnalysersRef.current.values()) { try { ctx.close(); } catch { /* already closed */ } }
      speakerAnalysersRef.current.clear();
    };
  }, []);

  const attachStream = (peerId: string, stream: MediaStream) => {
    streamRegistryRef.current.set(peerId, stream);
    // If a recording is already running, fold the new arrival in — otherwise anyone who
    // joins mid-recording is silent in the file.
    addPeerToRecordingMix(peerId, stream);
    // The registry is a ref, so tiles can't react to it — mirror membership into
    // state so a tile can drop its "Connecting…" overlay the moment media lands.
    setStreamedPeerIds((prev) => (prev.has(peerId) ? prev : new Set(prev).add(peerId)));
    // Bounded and cancellable. This used to recurse at 5 Hz with no cap and no teardown
    // check, so a peer whose tile never mounted (spotlight hidden behind a skeleton, say)
    // left a timer holding its MediaStream and this closure alive past unmount, one per peer.
    // Ten seconds is far longer than a tile takes to mount; `attachVideoRef` is the real
    // backstop, re-attaching from the registry whenever an element does appear.
    let attempts = 0;
    const tryAttach = () => {
      if (teardownRef.current) return;
      const videoEl = videoRefs.current?.[peerId];
      if (videoEl) {
        videoEl.srcObject = stream;
        applySink(videoEl);
        videoEl.play().catch(console.warn);
        attachSpeakerAnalyser(peerId, stream);
        return;
      }
      if (attempts++ >= 50) {
        console.warn(`[media] gave up attaching ${peerId} after ${attempts} tries; ref callback will retry`);
        return;
      }
      const handle = window.setTimeout(tryAttach, 200);
      attachTimersRef.current.add(handle);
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
      applySink(el);
      const stream = streamRegistryRef.current.get(peerId);
      if (stream) {
        el.srcObject = stream;
        el.play().catch(console.warn);
      }
    }
    // videoRefs must be a real dependency: useCallTypes' reset() swaps in a fresh
    // createRef(), and with an empty array this callback would keep writing into
    // the orphaned object while attachStream (a plain function) reads the new one —
    // remote video would silently never attach. Benign only while reset() is
    // immediately followed by unmount; a rejoin-in-place would expose it.
  }, [videoRefs, applySink]);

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

  // Gallery tile geometry — recomputed when the tile count changes, and by the
  // observer/resize listener inside the hook when the window or column does.
  const galleryTileCount = remotePeerIds.length + 1;
  const [galleryRef, gallerySpace] = useAvailableTileSpace(
    [galleryTileCount, isPhone],
    controlsContainer ?? null,
  );
  const galleryMeasured = gallerySpace.width > 0 && gallerySpace.height > 0;
  const galleryTileWidth =
    isPhone || !galleryMeasured
      ? null
      : fitTiles(galleryTileCount, gallerySpace.width, gallerySpace.height);
  // The phone counterpart: same measurement, fitted down one column instead of
  // across a grid. Null off phones, so only ever one of the two is set.
  const galleryTileHeight =
    isPhone && galleryMeasured
      ? fitPhoneTileHeight(galleryTileCount, gallerySpace.width, gallerySpace.height)
      : null;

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
      {/* Above the media banner: if the presence socket is down the media link is down too,
          and "you are offline" explains that, where "reconnecting video" does not.
          Deliberately not dismissable while it is recovering on its own — there is nothing to
          acknowledge, and it clears itself the moment the socket is back. */}
      {(() => {
        const notice = presenceLinkNotice(linkState);
        if (!notice) return null;
        return (
          <Alert
            severity={notice.severity}
            sx={{ mb: 1 }}
            icon={notice.showRetry ? undefined : <CircularProgress size={18} color="inherit" />}
            action={
              notice.showRetry ? (
                <Button color="inherit" size="small" onClick={() => retryPresenceRef.current?.()}>
                  Retry
                </Button>
              ) : undefined
            }
          >
            {notice.message}
          </Alert>
        );
      })()}

      {/* Dismissal alone left the user with nothing to do about it; Retry rebuilds
          the PeerJS peer from scratch, which is what actually clears this state. */}
      {mediaLinkError && (
        <Alert
          severity="warning"
          sx={{ mb: 1 }}
          onClose={() => setMediaLinkError(null)}
          action={
            <Button color="inherit" size="small" onClick={() => retryMediaLinkRef.current?.()}>
              Retry
            </Button>
          }
        >
          {mediaLinkError}
        </Alert>
      )}

      {/* Persistent for the whole recording, not just the moment it starts: the dialog is
          dismissed in a second and the participant needs to be able to check at any point
          whether they are still being recorded. */}
      {remoteRecording && (
        <Alert
          severity="error"
          icon={
            <Box sx={{
              width: 10, height: 10, borderRadius: "50%", bgcolor: "error.main",
              alignSelf: "center",
              animation: "record-pulse 1.5s ease-in-out infinite",
            }} />
          }
          sx={{ mb: 1 }}
        >
          This session is being recorded.
        </Alert>
      )}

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
        // SPOTLIGHT MODE — capped to 1000px and centered rather than filling the
        // video column at whatever width it happens to have. The column used to
        // share the stage with the editor column (max ~75% of it while sharing),
        // which incidentally kept this reasonably sized; on a wide stage this
        // tile would otherwise stretch a screen-share capture — fixed source
        // resolution — well past it, reading as oversized and soft/blurry.
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1, width: "100%", maxWidth: 1000, mx: "auto" }}>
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
              // Remote peer is sharing — show their stream full-size.
              //
              // Deliberately NOT gated on `isCameraLoading`: that is this device's own camera
              // acquisition, which has nothing to do with someone else's screen. Gating on it
              // meant the <video> was never mounted while the local camera came up, so
              // `spotlightVideoRef` never fired and the already-arrived share could not
              // attach at all — the viewer sat on a skeleton while attachStream retried.
              <>
                <video
                  ref={spotlightVideoRef}
                  autoPlay playsInline muted={remoteAudioMuted}
                  style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                />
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
        <Box
          ref={galleryRef}
          sx={{
            display: "flex", flexWrap: "wrap", gap: 1,
            // Centring turns spare space into breathing room around the tiles rather
            // than a dead band under them. Phones top-align: they are the layout that
            // actually overflows, and centred overflow strands the first tile above
            // the scroll origin where it cannot be reached.
            justifyContent: "center",
            alignContent: isPhone ? "flex-start" : "center",
            flex: 1, minHeight: 0,
            // Rarely engages now that both layouts fit their tiles to the measured
            // space — but tiles bottom out at a legibility floor, and scrolling beats
            // clipping a participant. Phones had no overflow here at all, so the
            // excess escaped into the body band and scrolled the whole room.
            overflowY: "auto",
          }}
        >
          {/* Local tile */}
          <Box sx={{
            position: "relative",
            ...galleryTileSx(galleryTileWidth, galleryTileHeight),
            minWidth: 0,
            bgcolor: "brand.surface2", borderRadius: 2, overflow: "hidden",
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
              hasStream={streamedPeerIds.has(peerId)}
              tileWidth={galleryTileWidth}
              tileHeight={galleryTileHeight}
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
          // xs padding is 8px, not 16: the bar is nowrap inside a shell that clips
          // overflow, so every horizontal pixel here is one the exit button loses.
          ? { width: "100%", height: "100%", px: { xs: 1, sm: 3 } }
          : { bgcolor: "background.paper", borderRadius: 2, py: { xs: 1.5, sm: 1 }, px: { xs: 2, sm: 1.5 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }),
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
      }}>
        {/* Three equal zones (left timer / centre controls / right actions). The
            side zones are both flex:1, so the centre group lands dead-centre in the
            bar no matter how wide either side is — which is what keeps the lawyer's
            bar reading identically to the client's despite the extra End Session
            button. Previously the icons were pushed left by whatever sat to their
            right, so the two roles saw visibly different control layouts. */}
        {/* Empty by design. The elapsed time lived here until it proved to be the
            header band's chip a second time, same value and same source. The zone
            stays: its flex:1 is half of what centres the control group. */}
        <Box sx={{ display: "flex", alignItems: "center", flex: { sm: 1 }, minWidth: 0 }} />

        {/* Icon buttons — flex:1 on mobile spreads them evenly (Fitts's Law). */}
        <Box sx={{ display: "flex", gap: 1, alignItems: "center", flex: { xs: 1, sm: "0 0 auto" }, justifyContent: { xs: "space-around", sm: "center" } }}>
          <Tooltip title={isMuted ? "Unmute" : "Mute"}>
            <IconButton onClick={toggleMute} size="medium" sx={{ color: isMuted ? "error.main" : "text.primary", bgcolor: isMuted ? "error.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isMuted ? "error.light" : "action.selected" } }}>
              {isMuted ? <MicOffIcon /> : <MicIcon />}
            </IconButton>
          </Tooltip>

          <Tooltip title={isCameraOff ? "Turn camera on" : "Turn camera off"}>
            <IconButton onClick={toggleCamera} size="medium" sx={{ color: isCameraOff ? "error.main" : "text.primary", bgcolor: isCameraOff ? "error.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isCameraOff ? "error.light" : "action.selected" } }}>
              {isCameraOff ? <VideocamOffIcon /> : <VideocamIcon />}
            </IconButton>
          </Tooltip>

          {/* On a browser that cannot capture a screen the menu would offer one live
              item and one that always fails, so the button drops the menu and becomes
              Present outright. The outer guard covers the optional prop: with neither
              half available there is nothing for the button to do. */}
          {(canShareDisplay || onPresentDocumentRequest) && (
            <Tooltip title={isSharingScreen ? "Stop sharing" : canShareDisplay ? "Share screen or present" : "Present a document"}>
              <IconButton
                // Stopping is unambiguous, so it stays a single press. Starting offers the
                // choice, because "show everyone this thing" is the same intent whether the
                // thing is a window or a document, and presenting was previously reachable
                // only by hunting through the side panel.
                onClick={(e) =>
                  isSharingScreen
                    ? confirmStopScreenShare()
                    : canShareDisplay
                      ? setShareMenuAnchor(e.currentTarget)
                      : onPresentDocumentRequest?.()
                }
                size="medium"
                aria-label={isSharingScreen ? "Stop sharing" : canShareDisplay ? "Share screen or present a document" : "Present a document"}
                sx={{ color: isSharingScreen ? "primary.main" : "text.primary", bgcolor: isSharingScreen ? "primary.light" : "action.hover", p: { xs: 1.5, sm: 1 }, "&:hover": { bgcolor: isSharingScreen ? "primary.light" : "action.selected" } }}
              >
                {isSharingScreen ? <StopScreenShareIcon /> : canShareDisplay ? <ScreenShareIcon /> : <DescriptionOutlinedIcon />}
              </IconButton>
            </Tooltip>
          )}
          <Menu
            anchorEl={shareMenuAnchor}
            open={Boolean(shareMenuAnchor)}
            onClose={() => setShareMenuAnchor(null)}
          >
            <MenuItem
              onClick={() => { setShareMenuAnchor(null); setShowAudioPrompt(true); }}
            >
              <ScreenShareIcon fontSize="small" sx={{ mr: 1.5 }} />
              Share your screen
            </MenuItem>
            <MenuItem
              onClick={() => { setShareMenuAnchor(null); onPresentDocumentRequest?.(); }}
            >
              <DescriptionOutlinedIcon fontSize="small" sx={{ mr: 1.5 }} />
              Present a document
            </MenuItem>
          </Menu>

          {/* Sits next to Share screen: both capture and broadcast the session, so they
              group naturally, and it stays clear of the destructive exit buttons on the
              right. Sized like every other control — it was a 10px Box dot against 24px
              icons, which read as a rendering glitch rather than a button. */}
          {!isPhone && role === "admin" && canShareDisplay && (
            <Tooltip title={isRecording ? "Stop recording" : "Start recording"}>
              <IconButton
                onClick={() => (isRecording ? stopRecording() : startRecording())}
                size="medium"
                aria-label={isRecording ? "Stop recording" : "Start recording"}
                sx={{
                  color: isRecording ? "error.main" : "text.primary",
                  bgcolor: isRecording ? "error.light" : "action.hover",
                  p: { xs: 1.5, sm: 1 },
                  "&:hover": { bgcolor: isRecording ? "error.light" : "action.selected" },
                  ...(isRecording && {
                    animation: "record-pulse 1.5s ease-in-out infinite",
                  }),
                }}
              >
                {isRecording ? <StopCircleIcon /> : <FiberManualRecordIcon />}
              </IconButton>
            </Tooltip>
          )}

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
              {/* One button, not two: Chat and People opened the same panel a tab
                  apart, so the second bought a preselected tab at the price of a bar
                  slot. Chat is kept as the one carrying an unread count; People stays
                  reachable from the panel's own tabs, the header's raised-hand chip,
                  and the phone's More menu. */}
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
              already forces its own spotlight layout regardless of this state.
              Needs two remote peers to mean anything: with one, "gallery" and
              "speaker" differ only in which of the two tiles is larger, so the
              1:1 consultation carried a button whose effect barely registered. */}
          {!isPhone && !isSharingScreen && remotePeerIds.length >= 2 && (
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

          {/* Desktop only. Its meaning lives entirely in a hover tooltip, which a
              touch device cannot show, so on a phone it was a 10px dot that said
              nothing — it reads as a labelled row in the More menu instead. */}
          {!isPhone && remotePeerIds.length > 0 && (
            <Tooltip title={qualityLabel[connQuality]}>
              <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: qualityColor[connQuality], flexShrink: 0 }} />
            </Tooltip>
          )}
        </Box>

        {/* Right zone — session exit. flex:1 mirrors the left zone so the centre
            group stays centred. Desktop carries Leave and, for the lawyer, End
            Session; the phone bar carries Leave alone (see below). */}
        <Box sx={{
          display: "flex", alignItems: "center", gap: 1,
          flex: { sm: 1 }, justifyContent: { sm: "flex-end" },
        }}>
        {/* On phones Leave becomes a circular icon matching the rest of the bar. As
            a full-width text button it wrapped onto its own row, which is what made
            the phone bar read as two stacked strips rather than one control bar.
            Same handler and same confirm dialog either way — only the presentation
            differs, and the dialog still carries the wording, so the destructive
            action is never a bare unlabelled tap. */}
        {isPhone ? (
          // Leave is the only exit on the bar. End Session moved into More: two
          // adjacent red targets 8px apart is a misfire on the one action that
          // cannot be undone, and dropping it is what brings the bar inside 360px.
          <Tooltip title="Leave call">
            <IconButton
              aria-label="Leave call"
              onClick={async () => {
                const confirmed = await confirmExit("Leave call?", "This will disconnect you from the session.", "Leave Call");
                if (confirmed) onEndCall();
              }}
              sx={{ p: 1.5, flexShrink: 0, bgcolor: "error.main", color: "error.contrastText", "&:hover": { bgcolor: "error.dark" } }}
            >
              <CallEndIcon />
            </IconButton>
          </Tooltip>
        ) : (
          <>
            <Button
              variant="contained" color="error" size="large" startIcon={<CallEndIcon />}
              onClick={async () => {
                const confirmed = await confirmExit("Leave call?", "This will disconnect you from the session.", "Leave Call");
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
                  const confirmed = await confirmExit(
                    "End session for all?",
                    "This will immediately end the session for every participant. This cannot be undone.",
                    "End Session",
                  );
                  if (confirmed) {
                    sendSignal({ type: "end-session", room, peerId: localPeerId });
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

        {/* Same two-remote threshold the bar's toggle uses. */}
        {!isSharingScreen && remotePeerIds.length >= 2 && (
          <MenuItem onClick={() => { setMoreAnchor(null); setLayoutMode((m) => (m === "gallery" ? "speaker" : "gallery")); }}>
            <ListItemIcon>
              {layoutMode === "gallery" ? <ViewSidebarIcon fontSize="small" /> : <GridViewIcon fontSize="small" />}
            </ListItemIcon>
            <ListItemText>{layoutMode === "gallery" ? "Speaker view" : "Gallery view"}</ListItemText>
          </MenuItem>
        )}

        {/* Recording is screen capture, so it is absent on the phones this menu is
            for — but the same menu serves a small tablet, which may be capable. */}
        {role === "admin" && canShareDisplay && (
          <MenuItem onClick={() => { setMoreAnchor(null); if (isRecording) stopRecording(); else startRecording(); }}>
            <ListItemIcon>
              {isRecording
                ? <StopCircleIcon fontSize="small" sx={{ color: "error.main" }} />
                : <FiberManualRecordIcon fontSize="small" />}
            </ListItemIcon>
            <ListItemText>{isRecording ? "Stop recording" : "Start recording"}</ListItemText>
          </MenuItem>
        )}

        <MenuItem onClick={() => { setMoreAnchor(null); setShowSettings(true); }}>
          <ListItemIcon><SettingsIcon fontSize="small" /></ListItemIcon>
          <ListItemText>Device settings</ListItemText>
        </MenuItem>

        {/* Not a command — the bar's quality dot, restated as something a touch
            device can actually read. `disabled` blocks the click, so keep it
            legible rather than letting it grey out to the disabled colour. */}
        {remotePeerIds.length > 0 && (
          <MenuItem disabled sx={{ "&.Mui-disabled": { opacity: 1 } }}>
            <ListItemIcon>
              <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: qualityColor[connQuality] }} />
            </ListItemIcon>
            <ListItemText
              slotProps={{ primary: { variant: "body2", color: "text.secondary" } }}
            >
              {qualityLabel[connQuality]}
            </ListItemText>
          </MenuItem>
        )}

        {role === "admin" && [
          <Divider key="end-session-divider" />,
          // Same handler and same confirm dialog as the desktop button; only the
          // position differs, so the irreversible action still cannot be a bare tap.
          <MenuItem
            key="end-session"
            onClick={async () => {
              setMoreAnchor(null);
              const confirmed = await confirmExit(
                "End session for all?",
                "This will immediately end the session for every participant. This cannot be undone.",
                "End Session",
              );
              if (confirmed) {
                sendSignal({ type: "end-session", room, peerId: localPeerId });
                onEndCall();
              }
            }}
            sx={{ color: "error.main" }}
          >
            <ListItemIcon><GavelIcon fontSize="small" sx={{ color: "error.main" }} /></ListItemIcon>
            <ListItemText>End session for all</ListItemText>
          </MenuItem>,
        ]}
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
