import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import SettingsIcon from "@mui/icons-material/Settings";
import DeviceSettingsDialog from "./Video/DeviceSettingsDialog";

import QuillEditor from "./Quill/QuillEditor";
import VideoConference from "./Video/VideoConference";
import AdminSidebar from "./Admin/Sidebar/Sidebar";
import ChatSidebar from "./Chat/Chat";

import { useEndCall, leaveRoomBeacon, leaveRoom, joinRoom } from "./Utils/RoomUtils";
import { useQuillState } from "./States/QuillStates";
import { useTokenState } from "./States/AuthStates";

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
  const initialUsername = role === "admin" ? "Admin" : readStoredUserName(room);

  const [showModal, setShowModal] = useState(role !== "admin" && !initialUsername);
  const [username, setUsername] = useState(initialUsername);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatForceOpen, setChatForceOpen] = useState(false);
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [selectedMicId, setSelectedMicId] = useState("");
  const [noiseCancellation, setNoiseCancellation] = useState(true);
  const [voiceEnhancement, setVoiceEnhancement] = useState(true);
  const [showDeviceSettings, setShowDeviceSettings] = useState(false);

  const hasJoinedCall = useRef(false);
  const hasJoinedRoom = useRef(false);
  const hasCalledJoinApi = useRef(false);
  const hasLeftRoom = useRef(false);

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
    if (!authContext) return;

    if (role === "admin" && authContext !== "lawyer") {
      navigate("/home", { replace: true });
      return;
    }

    if (role !== "admin" && authContext !== "client") {
      navigate("/admin/dashboard", { replace: true });
      return;
    }
  }, [authContext, role, navigate]);

  useEffect(() => {
    if (role === "admin") {
      setUsername("Admin");
      setShowModal(false);
      hasJoinedCall.current = true;
      hasJoinedRoom.current = true;
    }
  }, [role]);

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

  useEffect(() => {
    if (role === "admin" || showModal || !room || !username.trim() || hasJoinedRoom.current) {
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
  }, [room, role, showModal, username]);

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
      {/* Pre-join dialog — client only */}
      {role !== "admin" && (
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
            <Button
              variant="text"
              size="small"
              startIcon={<SettingsIcon />}
              onClick={() => setShowDeviceSettings(true)}
              sx={{ mt: 1.5, px: 0 }}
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

      {!showModal && (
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
            <Box sx={{ flex: "2 1 0", minWidth: 0 }}>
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
            <Box sx={{ flex: "1 1 0", minWidth: { xs: 0, lg: 320 } }}>
              <VideoConference
                displayName={username}
                cameraDeviceId={selectedCameraId}
                micDeviceId={selectedMicId}
                noiseCancellation={noiseCancellation}
                voiceEnhancement={voiceEnhancement}
                onEndCall={() =>
                  handleEndCall(room, role, navigate, clearYjsContent, leaveRoomOnce)
                }
                onScreenShareChange={(sharing) => setChatForceOpen(sharing)}
              />
            </Box>
          </Box>
        </Box>
      )}
    </>
  );
}

export default SessionPage;
