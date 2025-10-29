import { API_URL} from '../../config/api';
import { useQuillState } from "../States/QuillStates";
import { useCallTypes } from "../States/GlobalTypes";
import * as Y from "yjs";
import { NavigateFunction } from "react-router-dom";
import { fetchMetadata, convertToHex } from './NostrUtils';
import axios from "axios";



// Only utility, no React hook

export const generateRooms = async (
  setRooms: React.Dispatch<React.SetStateAction<any[]>>
) => {

  // const navigate = useNavigate();
  try {
    const db_result = await axios.get(`${API_URL}/db_api/rooms`, {
      withCredentials: true
    });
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
          host: metadata?.display_name || metadata?.name || room.room_name || "Unknown",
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
    await axios.post(`${API_URL}/db_api/join_room/${roomId}`);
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
    await axios.post(`${API_URL}/db_api/leave_room/${roomId}`);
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

// Utils/CallUtils.ts
export function useEndCall() {
  const {
    localVideoRef,
    videoRefs,
    peerRef,
    socketRef,
    localStreamRef,
    peers,
    setPeers,
    setRemotePeerIds,
    setLocalPeerId,
  } = useCallTypes();

  const handleEndCall = (
    room: string | undefined,
    role: string | null,
    navigate: NavigateFunction,
    clearYjsContent: () => void,
    leaveRoomFn: (room: string, cb: () => void) => void
  ) => {
    console.log("🔚 Ending call...");

    // Stop local media tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    // Clear local video
    if (localVideoRef.current) {
      localVideoRef.current.pause();
      localVideoRef.current.srcObject = null;
    }

    // Close remote peers
    Object.entries(peers).forEach(([peerId, conn]) => {
      const mediaConn = conn as {close: () => void};
      try {
        mediaConn.close();
      } catch (e) {
        console.warn("❌ Failed to close connection", e);
      }

      const remoteVideoEl = videoRefs.current?.[peerId];
      if (remoteVideoEl) {
        remoteVideoEl.pause();
        remoteVideoEl.srcObject = null;
      }
    });

    // Destroy PeerJS
    if (peerRef?.current) {
      peerRef.current.destroy();
      peerRef.current = null;
    }

    // Close WebSocket
    if (socketRef?.current) {
      socketRef.current.close();
      socketRef.current = null;
    }

    // Reset state
    setPeers({});
    setRemotePeerIds([]);
    setLocalPeerId("");
    if (videoRefs?.current) {
      videoRefs.current = {};
    }

    // Leave room + navigate
    if (room) {
      leaveRoomFn(room, () => {
        clearYjsContent();
        if (role === "admin") navigate("/admin/dashboard");
        else navigate("/home");
      });
    }
  };

  return { handleEndCall };
}