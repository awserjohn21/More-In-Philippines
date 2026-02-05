import { useQuillState } from "../States/QuillStates";
import { useCallTypes } from "../States/GlobalTypes";
import * as Y from "yjs";
import { NavigateFunction } from "react-router-dom";
import { fetchMetadata, convertToHex } from './NostrUtilsGlobal';
import api from "../Utils/apiClient";
import { stopAllLocalMediaTracks } from "./MediaTrackUtils";

// Only utility, no React hook

export const generateRooms = async (
  setRooms: React.Dispatch<React.SetStateAction<any[]>>
) => {

  // const navigate = useNavigate();
    try {
    const db_result = await api.get(`/db_api/rooms`);
    const roomsFromDB = db_result.data;
    console.log("roomsFromDB", roomsFromDB);

    const roomsWithMetadata = await Promise.all(
      roomsFromDB.map(async (room: any) => {
        const npub = room.room_name.toString();
        const hex = convertToHex(npub);
        let metadata = null;

        if (hex) {
          metadata = await fetchMetadata(hex);
        }

        return {
          id: room.room_id,
          roomName: room.room_id,
          host: metadata?.display_name || metadata?.name || room.room_name,
          isActive: room.active,
          userCount: room.user_count,
        };
      })
    );

    setRooms(roomsWithMetadata);
  } catch (err) {
    console.error("Error loading rooms from DB:", err);
    throw err;
  }
};

export const joinRoom = async (
  roomId: string,
  navigate: (path: string) => void,
  isAdmin: boolean
) => {
  try {
  await api.post(`/db_api/join_room/${roomId}`);
    if (isAdmin) {
      navigate(`/session/${roomId}?role=admin`);
    }else{
      navigate(`/session/${roomId}`);
    }
  } catch (error) {
    console.error("Error joining room:", error);
  }
};

export const leaveRoom = async (
  roomId: string,
  onSuccess: () => void,
) => {
  try {
  await api.post(`/db_api/leave_room/${roomId}`);
    onSuccess();
  } catch (error) {
    console.error("Failed to leave room", error);
  }
};

export const registerClearYjsContent = (ytext: Y.Text | null) => {
  useQuillState.setState({
    clearYjsContent: () => {
      if (ytext) {
        ytext.delete(0, ytext.length);
      }
      useQuillState.getState().clearQuill(); // also clear local state
    },
  });
};



export function useEndCall() {
  const {
    localVideoRef,
    videoRefs,
    peerRef,
    socketRef,
    peers,
    setPeers,
    setRemotePeerIds,
    setLocalPeerId,
  } = useCallTypes();

  const cleanUpUI = () => {
    // Stop the local video element
    if (localVideoRef.current) {
      localVideoRef.current.pause();
      localVideoRef.current.srcObject = null; // Make sure no stream is being displayed
    }

    // Check if videoRefs.current is not null before cleaning up remote video elements
    if (videoRefs.current) {
      Object.values(videoRefs.current).forEach((videoEl) => {
        if (videoEl) {
          videoEl.pause();
          videoEl.srcObject = null; // Remove any streams from remote peers
        }
      });
    }
  };

  const closePeerConnections = () => {
    // Close all PeerJS connections
    Object.entries(peers).forEach(([peerId, conn]) => {
      const mediaConn = conn as { close: () => void };
      try {
        mediaConn.close(); // Close each peer connection
      } catch (e) {
        console.warn("❌ Failed to close connection with peer:", e);
      }
    });

    // Destroy PeerJS instance
    if (peerRef?.current) {
      peerRef.current.destroy();
      peerRef.current = null; // Nullify to prevent further access
    }
  };

  const closeWebSocket = () => {
    // Close WebSocket connection
    if (socketRef?.current) {
      socketRef.current.close();
      socketRef.current = null; // Nullify WebSocket reference
    }
  };

  const handleEndCall = (
    room: string | undefined,
    role: string | null,
    navigate: NavigateFunction,
    clearYjsContent: () => void,
    leaveRoomFn: (room: string, cb: () => void) => void
  ) => {
    console.log("🔚 Ending call...");

    // Stop all camera/mic tracks and clear store ref (handles Strict Mode orphaned streams too)
    stopAllLocalMediaTracks();

    // Clean up the UI (remove video sources and stop playback)
    cleanUpUI();

    // Close all remote peer connections (PeerJS)
    closePeerConnections();

    // Close the WebSocket connection
    closeWebSocket();

    // Reset state
    setPeers({});
    setRemotePeerIds([]);
    setLocalPeerId("");

    // Clear video refs
    if (videoRefs?.current) {
      videoRefs.current = {}; // Clear the video refs object
    }

    // Leave the room and navigate
    if (room) {
      leaveRoomFn(room, () => {
        clearYjsContent(); // Clear shared Yjs and local state
        if (role === "admin") navigate("/admin/dashboard");
        else navigate("/home");
      });
    }
  };

  return { handleEndCall };
}
