import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Box,
  Button,
  Chip,
  LinearProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import SettingsIcon from "@mui/icons-material/Settings";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import DeviceSettingsDialog from "./Video/DeviceSettingsDialog";

import QuillEditor from "./Quill/QuillEditor";
import VideoConference from "./Video/VideoConference";
import AdminSidebar from "./Admin/Sidebar/Sidebar";
import ChatSidebar from "./Chat/Chat";

import { useEndCall, leaveRoomBeacon, leaveRoom, joinRoom, fetchRoomUserCount } from "./Utils/RoomUtils";
import { useQuillState } from "./States/QuillStates";
import { useTokenState } from "./States/AuthStates";
import { consumeSnapshot } from "./Utils/SessionRecovery";
import { showAlert } from "./Utils/AlertContext";
import { fetchMetadata, convertToHex } from "./Utils/NostrUtilsGlobal";
import api from "./Utils/apiClient";
import { getNamespacedAccountInfo } from "./Utils/AuthContext";

const getRoomUserNameKey = (roomId: string) => `session.userName.${roomId}`;

const readStoredUserName = (roomId?: string) => {
  if (!roomId) return "";
  try {
    return sessionStorage.getItem(getRoomUserNameKey(roomId)) ?? "";
  } catch {
    return "";
  }
};

const writeStoredUserName = (roomId: string, name: string) => {
  try {
    sessionStorage.setItem(getRoomUserNameKey(roomId), name);
  } catch {
    // No-op when sessionStorage is unavailable.
  }
};

const clearStoredUserName = (roomId?: string) => {
  if (!roomId) return;
  try {
    sessionStorage.removeItem(getRoomUserNameKey(roomId));
  } catch {
    // No-op when sessionStorage is unavailable.
  }
};

/**
 * Main session page: name entry dialog, collaborative Quill editor, video conference, and chat.
 * Handles join/leave room lifecycle and admin vs participant behavior.
 */
function SessionPage() {
  const navigate = useNavigate();
  const { room } = useParams();
  const queryParams = new URLSearchParams(window.location.search);
  const role = queryParams.get("role");
  const authContext = useTokenState((state) => state.authContext);
  const npub = useTokenState((state) => state.npub);
  const setAuthContext = useTokenState((state) => state.setAuthContext);
  const initialUsername = role === "admin" ? "Admin" : readStoredUserName(room);

  const [showModal, setShowModal] = useState(role !== "admin" && !initialUsername);
  const [username, setUsername] = useState(initialUsername);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatForceOpen, setChatForceOpen] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [selectedMicId, setSelectedMicId] = useState("");
  const [noiseCancellation, setNoiseCancellation] = useState(true);
  const [voiceEnhancement, setVoiceEnhancement] = useState(true);
  const [showDeviceSettings, setShowDeviceSettings] = useState(false);
  const [clientLobbyState, setClientLobbyState] = useState<"joining" | "waiting" | "admitted" | "denied" | "full" | "unreachable">("joining");
  const [roomUserCount, setRoomUserCount] = useState(0);
  // Bumped by the "unreachable" overlay's Retry button to force a full remount of
  // VideoConference — a clean presence/PeerJS reconnect rather than reusing whatever
  // half-dead state got it into "unreachable" in the first place.
  const [sessionRetryKey, setSessionRetryKey] = useState(0);
  const [isCheckingCapacity, setIsCheckingCapacity] = useState(role !== "admin");
  const [clientAuthStatus, setClientAuthStatus] = useState<"pending" | "authenticated" | "unauthenticated">(
    role === "admin" || authContext === "client" ? "authenticated" : "pending"
  );

  const hasJoinedCall = useRef(false);
  const hasJoinedRoom = useRef(false);
  const hasCalledJoinApi = useRef(false);
  const hasLeftRoom = useRef(false);
  const hasVerifiedAuth = useRef(false);
  const hasCheckedCapacity = useRef(false);

  const { handleEndCall } = useEndCall();
  const clearYjsContent = useQuillState((state) => state.clearYjsContent);

  /** Joins a room once and marks refs used by leave flows. */
  const joinSessionOnce = async (roomId: string) => {
    if (hasJoinedRoom.current) return;
    await joinRoom(roomId);
    hasJoinedRoom.current = true;
    hasJoinedCall.current = true;
    hasCalledJoinApi.current = true;
    hasLeftRoom.current = false;
  };

  /** Calls leaveRoom API only if this user joined via join_room API, then runs onSuccess. */
  const leaveRoomOnce = (roomId: string, onSuccess: () => void) => {
    if (hasLeftRoom.current) return;
    hasLeftRoom.current = true;
    if (role !== "admin") {
      clearStoredUserName(roomId);
    }
    if (hasCalledJoinApi.current) {
      leaveRoom(roomId, onSuccess);
    } else {
      onSuccess();
    }
  };

  useEffect(() => {
    console.log("[rejoin] SessionPage auth-effect", { authContext, role });
    if (!authContext) return;

    if (role === "admin" && authContext !== "lawyer") {
      console.log("[rejoin] auth-effect bouncing admin → /home (authContext was not 'lawyer')");
      navigate("/home", { replace: true });
      return;
    }

    if (role !== "admin" && authContext !== "client") {
      console.log("[rejoin] auth-effect bouncing non-admin → /admin/dashboard (authContext was not 'client')");
      navigate("/admin/dashboard", { replace: true });
      return;
    }
  }, [authContext, role, navigate]);

  // Verify client authentication on mount — handles direct URL access and page reloads.
  useEffect(() => {
    if (role === "admin" || hasVerifiedAuth.current) return;
    // The `authContext === "client"` fast path below skips the verify_bearer call below
    // entirely — fine for clientAuthStatus itself, but `/db_api/join_room` and
    // `/db_api/leave_room` are deliberately unauthenticated (no-op acks), so for a client
    // this verify_bearer call is the ONLY thing in this whole page that ever exercises the
    // access token. A hard reload clears `npub` (in-memory only, see AuthStates.tsx), and
    // without this call actually firing, nothing ever 401s to trigger the silent refresh
    // that would otherwise re-derive it from the new token — leaving npub permanently null
    // for the rest of the session (room-chat's encryption badge stuck on "Unavailable", and
    // the presence "join" message broadcasting npub: null to every other participant). So
    // the fast path only applies once npub is confirmed already known.
    if (authContext === "client" && npub) {
      setClientAuthStatus("authenticated");
      return;
    }
    // Don't demote a confirmed non-client (lawyer / super_admin) to client.
    // During a route exit from /session/27 → /admin/dashboard, the URL briefly drops
    // ?role=admin, the guard above releases, and an unchecked verify_bearer call would
    // pollute authContext to "client" — bouncing the lawyer on every subsequent rejoin.
    if (authContext && authContext !== "client") {
      setClientAuthStatus("authenticated");
      return;
    }
    hasVerifiedAuth.current = true;
    api.get("/api/verify_bearer", { headers: { "X-Auth-Context": "client" } })
      .then(() => {
        setAuthContext("client");
        setClientAuthStatus("authenticated");
      })
      .catch(() => {
        setClientAuthStatus("unauthenticated");
        setIsCheckingCapacity(false);
      });
  // authContext is checked as a fast-path; hasVerifiedAuth ref prevents duplicate API calls.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authContext, role]);

  // Pre-check room capacity for authenticated clients before showing the name dialog.
  useEffect(() => {
    if (role === "admin" || !room || clientAuthStatus !== "authenticated") return;
    if (hasCheckedCapacity.current) return;
    hasCheckedCapacity.current = true;
    fetchRoomUserCount(room).then((count) => {
      if (count >= 5) {
        setRoomUserCount(count);
        setClientLobbyState("full");
      }
    }).finally(() => {
      setIsCheckingCapacity(false);
    });
  // Fires once when clientAuthStatus reaches "authenticated"; room and role are stable.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientAuthStatus]);

  useEffect(() => {
    if (role !== "admin") return;
    setShowModal(false);
    hasVerifiedAuth.current = true; // prevent client-verify from firing during route exit when role drops to null
    hasJoinedCall.current = true;
    hasJoinedRoom.current = true;

    const loadName = async () => {
      const hex = npub ? convertToHex(npub) : null;
      if (hex) {
        const meta = await fetchMetadata(hex);
        const name = meta?.display_name || meta?.name;
        if (name?.trim()) { setUsername(name.trim()); return; }
      }
      setUsername("Admin");
    };
    loadName();
  }, [role, npub]);

  // Pre-fill display name from Nostr profile for authenticated clients.
  useEffect(() => {
    if (role === "admin" || clientAuthStatus !== "authenticated") return;
    if (readStoredUserName(room)) return; // Respect a name already set for this room.
    const accountInfo = getNamespacedAccountInfo("client");
    const hexPubkey = accountInfo?.pubkey as string | undefined;
    if (!hexPubkey) return;
    fetchMetadata(hexPubkey).then((meta) => {
      const name = meta?.display_name || meta?.name;
      if (name?.trim()) setUsername(name.trim());
    }).catch(() => { /* silent fallback — user can type their name manually */ });
  // Runs once when auth is confirmed; room and role are stable for the session lifetime.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientAuthStatus]);

  useEffect(() => {
    if (role === "admin") return;
    const storedName = readStoredUserName(room);
    setUsername(storedName);
    setShowModal(!storedName);
    hasJoinedCall.current = false;
    hasJoinedRoom.current = false;
    hasCalledJoinApi.current = false;
    hasLeftRoom.current = false;
  }, [room, role]);

  // Recovery hydration — runs once on mount when arriving from a MediaRecovery Tier 5 reload.
  // Restores device selections + audio prefs so the user lands back in the conference seamlessly.
  // The normal joinSessionOnce flow still fires after this; leaveRoomBeacon already fired on unload,
  // so DB counts stay balanced.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("recovering") !== "1") return;

    url.searchParams.delete("recovering");
    window.history.replaceState(null, "", url.toString());

    const snap = consumeSnapshot();
    if (!snap || snap.room !== room) return;

    setUsername(snap.displayName);
    setSelectedCameraId(snap.deviceSelections.cameraId);
    setSelectedMicId(snap.deviceSelections.micId);
    setNoiseCancellation(snap.preferences.noiseCancel);
    setVoiceEnhancement(snap.preferences.voiceEnhance);
    setShowModal(false);
    if (snap.role !== "admin") writeStoredUserName(snap.room, snap.displayName);

    showAlert("Audio reconnected", "success");
    // Runs exactly once at mount; subsequent state changes shouldn't re-trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (role === "admin" || clientAuthStatus !== "authenticated" || showModal || !room || !username.trim() || hasJoinedRoom.current || isCheckingCapacity || clientLobbyState === "full") {
      return;
    }

    const autoJoin = async () => {
      try {
        await joinSessionOnce(room);
      } catch (err) {
        console.error("Failed to auto-join room:", err);
      }
    };

    autoJoin();
  }, [room, role, showModal, username, isCheckingCapacity, clientLobbyState, clientAuthStatus]);

  /** Enters the session: hides dialog, joins room via API if not already joined. */
  const EnterSession = async () => {
    const trimmedName = username.trim();
    if (!trimmedName || !room) return;

    setUsername(trimmedName);
    setShowModal(false);

    try {
      await joinSessionOnce(room);
      writeStoredUserName(room, trimmedName);
    } catch (err) {
      console.error("Failed to join room:", err);
    }
  };

  useEffect(() => {
    const handleLeave = () => {
      if (hasJoinedCall.current && hasCalledJoinApi.current && room && !hasLeftRoom.current) {
        hasLeftRoom.current = true;
        leaveRoomBeacon(room);
      }
    };

    window.addEventListener("beforeunload", handleLeave);
    window.addEventListener("pagehide", handleLeave);

    const handlePopState = () => { handleLeave(); };
    window.addEventListener("popstate", handlePopState);

    return () => {
      handleLeave();
      window.removeEventListener("beforeunload", handleLeave);
      window.removeEventListener("pagehide", handleLeave);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [room]);

  return (
    <>
      {/* Loading spinner — shown while verifying auth or checking room capacity */}
      {role !== "admin" && (clientAuthStatus === "pending" || isCheckingCapacity) && (
        <Box sx={{
          position: "fixed", inset: 0, zIndex: 2000,
          display: "flex", alignItems: "center", justifyContent: "center",
          bgcolor: "grey.900",
        }}>
          <LinearProgress sx={{ width: "40%", borderRadius: 1 }} />
        </Box>
      )}

      {/* Auth gate — shown to unauthenticated clients attempting to join a private session */}
      {role !== "admin" && clientAuthStatus === "unauthenticated" && (
        <Dialog open={true} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ pb: 1 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <LockOutlinedIcon color="primary" fontSize="small" />
              <Typography variant="h5" sx={{ fontWeight: 600 }}>
                Login Required
              </Typography>
              <Chip label={`Room ${room}`} size="small" color="primary" />
            </Box>
          </DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary">
              This is a <strong>private legal discussion</strong>. Only registered MIL - Online
              clients may join this session. Please log in or create a client account to continue.
            </Typography>
          </DialogContent>
          <DialogActions sx={{ flexDirection: "column", gap: 1, p: 2, pt: 0 }}>
            <Button
              variant="contained"
              size="large"
              fullWidth
              onClick={() => navigate(`/login?role=client&redirect=/session/${room}`)}
            >
              Log In as Client
            </Button>
            <Button
              variant="outlined"
              size="large"
              fullWidth
              onClick={() => navigate(`/signup?role=client&redirect=/session/${room}`)}
            >
              Create a Client Account
            </Button>
            <Typography variant="caption" color="text.disabled" sx={{ textAlign: "center", pt: 0.5 }}>
              Session participants join as clients. Lawyers access sessions via their dashboard.
            </Typography>
          </DialogActions>
        </Dialog>
      )}

      {/* Pre-join dialog — authenticated clients only, suppressed when room is full or still checking */}
      {role !== "admin" && clientAuthStatus === "authenticated" && !isCheckingCapacity && clientLobbyState !== "full" && (
        <Dialog open={showModal} maxWidth="xs" fullWidth onClose={(_, reason) => { if (reason !== "escapeKeyDown") return; }}>
          <DialogTitle sx={{ pb: 1 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography variant="h5" sx={{ fontWeight: 600 }}>
                Join Session
              </Typography>
              <Chip label={`Room ${room}`} size="small" color="primary" />
            </Box>
          </DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Your name will be visible to all participants.
            </Typography>
            <TextField
              fullWidth
              autoFocus
              placeholder="Your name"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && EnterSession()}
            />
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, mt: 1 }}>
              <CheckCircleOutlinedIcon color="success" sx={{ fontSize: 16 }} />
              <Typography variant="caption" color="success.main">
                Logged in as a registered client
              </Typography>
            </Box>
            <Button
              variant="text"
              size="small"
              startIcon={<SettingsIcon />}
              onClick={() => setShowDeviceSettings(true)}
              sx={{ mt: 1, px: 0 }}
            >
              Test camera &amp; microphone
            </Button>
          </DialogContent>
          <DialogActions sx={{ p: 2, pt: 0 }}>
            <Button
              variant="contained"
              size="large"
              fullWidth
              disabled={!username.trim()}
              onClick={EnterSession}
            >
              Join Session
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {/* Device settings — accessible from pre-join dialog */}
      <DeviceSettingsDialog
        open={showDeviceSettings}
        initialCameraId={selectedCameraId}
        initialMicId={selectedMicId}
        initialNoiseCancel={noiseCancellation}
        initialVoiceEnhance={voiceEnhancement}
        onClose={({ cameraId, micId, noiseCancel, voiceEnhance }) => {
          setSelectedCameraId(cameraId);
          setSelectedMicId(micId);
          setNoiseCancellation(noiseCancel);
          setVoiceEnhancement(voiceEnhance);
          setShowDeviceSettings(false);
        }}
      />

      {!showModal && !isCheckingCapacity && clientAuthStatus !== "unauthenticated" && (
        <Box
          className={`session-shell ${isChatOpen ? "session-shell--chat-open" : ""}`}
          sx={{ minHeight: "100vh", bgcolor: "grey.50" }}
        >
          <ChatSidebar userName={username} onOpenChange={setIsChatOpen} forceOpen={chatForceOpen} />
          {role === "admin" && <AdminSidebar />}

          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", lg: "row" },
              gap: 2,
              p: { xs: 2, sm: 3 },
            }}
          >
            {/* Editor column */}
            <Box sx={{ flexGrow: isScreenSharing ? 1 : 2, flexShrink: 1, flexBasis: 0, minWidth: 0, transition: "flex-grow 0.35s ease" }}>
              {/* Session header */}
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2, flexWrap: "wrap" }}>
                <Typography variant="h6" sx={{ fontWeight: 700 }}>
                  Session
                </Typography>
                <Chip label={`Room ${room}`} size="small" />
                <Typography variant="caption" color="text.secondary">
                  You: {username}
                </Typography>
              </Box>
              <QuillEditor />
            </Box>

            {/* Video column */}
            <Box sx={{ flexGrow: isScreenSharing ? 3 : 1, flexShrink: 1, flexBasis: 0, minWidth: { xs: 0, lg: 320 }, transition: "flex-grow 0.35s ease" }}>
              <VideoConference
                key={sessionRetryKey}
                displayName={username}
                cameraDeviceId={selectedCameraId}
                micDeviceId={selectedMicId}
                noiseCancellation={noiseCancellation}
                voiceEnhancement={voiceEnhancement}
                // Keeps this component the single owner of the audio prefs when they
                // are changed from the in-call settings dialog.
                onAudioPrefsChange={({ noiseCancellation: nc, voiceEnhancement: ve }) => {
                  setNoiseCancellation(nc);
                  setVoiceEnhancement(ve);
                }}
                role={role}
                onLobbyStateChange={role !== "admin" ? (state) => {
                  setClientLobbyState(state);
                  if (state === "full") setRoomUserCount(5);
                } : undefined}
                onEndCall={() =>
                  handleEndCall(room, role, navigate, clearYjsContent, leaveRoomOnce)
                }
                onScreenShareChange={(sharing) => { setChatForceOpen(sharing); setIsScreenSharing(sharing); }}
              />
            </Box>
          </Box>
        </Box>
      )}

      {/* ── Full-screen lobby: connecting, waiting, denied, full, or unreachable ──
           Gated on the same pre-conditions as the session-shell block below, so this can
           only appear once VideoConference has actually had a chance to mount and attempt
           a knock. clientLobbyState defaults to "joining" before VideoConference ever
           mounts — without this gate, the overlay would paint over (and permanently hide)
           the "Join Session" dialog on first render, so the user could never dismiss it
           and VideoConference would never mount at all. ── */}
      {role !== "admin" && !showModal && !isCheckingCapacity && clientAuthStatus !== "unauthenticated" && clientLobbyState !== "admitted" && (
        <Box sx={{
          position: "fixed", inset: 0, zIndex: 2000,
          bgcolor: "grey.900",
          display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
          gap: 3, p: 4,
        }}>
          {clientLobbyState === "joining" ? (
            <>
              <LinearProgress sx={{ width: "50%", borderRadius: 1, mb: 1 }} />
              <Typography variant="h5" sx={{ color: "common.white", fontWeight: 700 }}>
                Connecting to session…
              </Typography>
              <Chip label={`Room ${room}`} size="small" sx={{ color: "grey.400", borderColor: "grey.600" }} variant="outlined" />
            </>
          ) : clientLobbyState === "waiting" ? (
            <>
              <LinearProgress sx={{ width: "50%", borderRadius: 1, mb: 1 }} />
              <Box sx={{ textAlign: "center" }}>
                <Typography variant="h5" sx={{ color: "common.white", fontWeight: 700, mb: 1 }}>
                  Waiting for admission
                </Typography>
                <Typography variant="body1" sx={{ color: "grey.400" }}>
                  The lawyer will let you in shortly.
                </Typography>
              </Box>
              <Chip label={`Room ${room}`} size="small" sx={{ color: "grey.400", borderColor: "grey.600" }} variant="outlined" />
            </>
          ) : clientLobbyState === "full" ? (
            <>
              <Typography variant="h5" sx={{ color: "warning.main", fontWeight: 700 }}>
                Session is full
              </Typography>
              <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
                <Chip label={`Room ${room}`} size="small" variant="outlined" sx={{ color: "grey.400", borderColor: "grey.600" }} />
                <Chip label={`${roomUserCount} / 5`} size="small" color="warning" sx={{ fontWeight: 700 }} />
              </Box>
              <Typography variant="body1" sx={{ color: "grey.400", textAlign: "center" }}>
                This session has reached its maximum capacity.
              </Typography>
              <Button
                variant="outlined"
                color="warning"
                size="large"
                onClick={() => navigate("/home", { replace: true })}
              >
                Go Back
              </Button>
            </>
          ) : clientLobbyState === "unreachable" ? (
            <>
              <Typography variant="h5" sx={{ color: "error.main", fontWeight: 700 }}>
                Couldn't reach the session server
              </Typography>
              <Typography variant="body1" sx={{ color: "grey.400", textAlign: "center" }}>
                Check your connection and try again. If this keeps happening, report an issue.
              </Typography>
              <Box sx={{ display: "flex", gap: 1.5 }}>
                <Button
                  variant="contained"
                  color="primary"
                  size="large"
                  onClick={() => {
                    setClientLobbyState("joining");
                    setSessionRetryKey((k) => k + 1);
                  }}
                >
                  Retry
                </Button>
                <Button
                  variant="outlined"
                  color="inherit"
                  size="large"
                  sx={{ color: "grey.400", borderColor: "grey.600" }}
                  onClick={() => navigate("/home", { replace: true })}
                >
                  Go Back
                </Button>
              </Box>
            </>
          ) : (
            <>
              <Typography variant="h5" sx={{ color: "error.main", fontWeight: 700 }}>
                Entry denied
              </Typography>
              <Typography variant="body1" sx={{ color: "grey.400", textAlign: "center" }}>
                You were not admitted to this session.
              </Typography>
              <Button
                variant="outlined"
                color="error"
                size="large"
                onClick={() => navigate("/home", { replace: true })}
              >
                Leave
              </Button>
            </>
          )}
        </Box>
      )}
    </>
  );
}

export default SessionPage;
