import { useQuillState } from "../States/QuillStates";
import { useCallTypes } from "../States/GlobalTypes";
import { NavigateFunction } from "react-router-dom";
import { fetchMetadata, convertToHex } from './NostrUtilsGlobal';
import api from "../Utils/apiClient";
import { useTokenState } from "../States/AuthStates";
import { useRef } from "react";
import { API_URL } from "../../config/api";
import { clearReloadHistory } from "./SessionRecovery";
import { clearRoomChatHistory, resolveRoomChatOwnerKey } from "./roomChatCache";

// Only utility, no React hook

/** One `rooms` row as `GET /db_api/rooms` returns it — Rust `RoomInfo`, every column NOT NULL. */
export interface RoomRow {
  room_id: number;
  room_name: string;
  user_count: number;
  active: boolean;
}

/** A room as `generateRooms` hands it to a caller: the DB row plus a resolved host name. */
export interface RoomListEntry {
  id: number;
  /**
   * Holds `room_id`, not `room_name` — almost certainly a bug, but typing it as `number`
   * documents the behaviour instead of silently changing it. Fixing it belongs in a change
   * that can verify whatever renders this.
   */
  roomName: number;
  /** Nostr kind-0 display name for the host, falling back to the raw npub held in `room_name`. */
  host: string;
  isActive: boolean;
  userCount: number;
}

/** Fetches rooms from the API and enriches them with Nostr metadata. */
export const generateRooms = async (
  setRooms: React.Dispatch<React.SetStateAction<RoomListEntry[]>>
) => {

  // const navigate = useNavigate();
  try {
    const db_result = await api.get<RoomRow[]>(`/db_api/rooms`);
    const roomsFromDB = db_result.data;

    const roomsWithMetadata = await Promise.all(
      roomsFromDB.map(async (room) => {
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

/** Returns the live in-memory user count for a room from the WebSocket actor.
 *  Uses the authoritative in-memory map rather than the DB user_count column,
 *  which can lag by the duration of an async DB update (~10–100 ms). */
export const fetchRoomUserCount = async (roomId: string): Promise<number> => {
  try {
    const result = await api.get(`/ws/rooms/${roomId}/occupancy`);
    return result.data.count ?? 0;
  } catch {
    return 0;
  }
};

/** One room's live occupancy and its current session epoch. */
export interface RoomSession {
  count: number;
  sessionEpoch: number;
}

/**
 * Reads occupancy and session epoch together.
 *
 * Deliberately **throws** rather than returning a default, unlike `fetchRoomUserCount`
 * above. The epoch namespaces every Yjs document in the room, so a caller that silently
 * fell back to a bare room id would reinstate exactly the cross-session leak the epoch
 * exists to close — a previous client's documents and chat showing up in the next
 * consultation. This is a confidentiality control, so it fails closed and the room
 * refuses to open.
 */
export const fetchRoomSession = async (roomId: string): Promise<RoomSession> => {
  const result = await api.get(`/ws/rooms/${roomId}/occupancy`);
  const sessionEpoch = result.data?.session_epoch;
  if (typeof sessionEpoch !== "number") {
    throw new Error("Room session epoch missing from occupancy response");
  }
  return { count: result.data.count ?? 0, sessionEpoch };
};
/** Notifies the backend that the current user joined a room. */
export const joinRoom = async (
  roomId: string,
) => {
  try {
    await api.post(`/db_api/join_room/${roomId}`);
  } catch (error) {
    console.error("Error joining room:", error);
  }
};

/** Sends a leave-room request via sendBeacon for reliable delivery on unload. */
export const leaveRoomBeacon = (roomId: string) => {
  const url = `${API_URL}/db_api/leave_room/${roomId}`;
  const blob = new Blob([JSON.stringify({})], { type: "application/json" }); // empty JSON payload

  const success = navigator.sendBeacon(url, blob);

  if (!success) {
    // Fallback to fetch with keepalive if beacon fails
    console.warn("⚠️ Beacon failed, trying fetch with keepalive");
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${useTokenState.getState().accessToken ?? ""}`,
      },
      body: JSON.stringify({}),
      keepalive: true, // Ensures request completes even if page unloads
    }).catch(err => console.error("❌ Fetch keepalive also failed:", err));
  }
};


/** Calls the leave-room API and executes a callback. */
export const leaveRoom = async (
  roomId: string,
  onSuccess: () => void,
) => {
  try {
    await api.post(`/db_api/leave_room/${roomId}`);
  } catch (error) {
    console.error("Failed to leave room", error);
    // Still run onSuccess so the user leaves the UI even if the API failed
  } finally {
    onSuccess();
  }
};

/**
 * Registers the room's "forget what I was looking at" function.
 *
 * It used to also do `ytext.delete(0, ytext.length)` on the room's shared document. A CRDT
 * delete is not local — it replicates — and `handleEndCall` runs this on every leave, for
 * every role, while the provider is still connected. So a client pressing Leave erased the
 * shared document out from under the lawyer still sitting in the room.
 *
 * Nothing needed that delete. Consultations are isolated by `session_epoch`, which
 * `end_session_for_room` bumps and every document name embeds — the next consultation opens a
 * different Yjs document, already empty. The delete bought no isolation and destroyed live work.
 */
export const registerClearLocalDocState = () => {
  useQuillState.setState({
    clearLocalDocState: () => {
      useQuillState.getState().clearQuill();
    },
  });
};



/** Hook providing the end-call flow: stops media, cleans UI, and closes connections. */
export function useEndCall() {
  const hasEndedCall = useRef(false);

  const {
    localVideoRef,
    videoRefs,
    peerRef,
    socketRef,
    peers,
    setPeers,
    setRemotePeerIds,
    setLocalPeerId,
    clearParticipants,
  } = useCallTypes();

  /** 
   * Stops local and remote video elements and clears their srcObject. 
   * Ensures that video playback is paused and memory is freed.
   */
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

  /** 
   * Closes all PeerJS media connections and destroys the Peer instance. 
   * Effectively terminates all active WebRTC calls.
   */
  const closePeerConnections = () => {
    // Close all PeerJS connections
    Object.entries(peers).forEach(([, conn]) => {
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

  /** 
   * Closes the signaling WebSocket and nulls the ref. 
   * Prevents further signaling messages from being processed.
   */
  const closeWebSocket = () => {
    // Close WebSocket connection
    if (socketRef?.current) {
      socketRef.current.close();
      socketRef.current = null; // Nullify WebSocket reference
    }
  };

  /**
   * Shared teardown for both exit paths below: stop media, clean UI, close
   * peers/WS, and navigate. The only behavioral difference between "End
   * Session" and "Leave Call" is whether the lawyer's persisted room chat
   * gets wiped — everything else (media/peer/socket teardown, Yjs clearing,
   * navigation target) is identical either way.
   */
  const performEndCall = (
    clearChatHistory: boolean,
    room: string | undefined,
    role: string | null,
    navigate: NavigateFunction,
    clearLocalDocState: () => void,
    leaveRoomFn: (room: string, cb: () => void) => void
  ) => {

    if (hasEndedCall.current) return;
    hasEndedCall.current = true;

    // Media teardown (including the raw getUserMedia stream held by the audio pipeline)
    // happens in VideoConference's unmount cleanup. Calling stopAllLocalMediaTracks() here
    // would only stop the processed stream and leave the raw capture alive — keeping the
    // hardware LED on and blocking the next getUserMedia call when the lawyer rejoins.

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
    clearParticipants();

    // Clear video refs
    if (videoRefs?.current) {
      videoRefs.current = {}; // Clear the video refs object
    }

    // Fully reset the Zustand call store — recreates localVideoRef/videoRefs with fresh
    // createRef() and zeroes the rest, so the next session mount starts with clean refs.
    useCallTypes.getState().reset();

    // A clean Leave/End is not a media-recovery event. Clear the recovery reload history
    // so the next session starts with a fresh Tier-5 budget. Otherwise a previous-session
    // media flap can silently deny the lawyer's rejoin its reload allowance.
    clearReloadHistory();

    /** Clears Yjs content and navigates to admin dashboard or home. */
    const doNavigate = () => {
      try {
        clearLocalDocState(); // Clear shared Yjs and local state
      } catch (e) {
        console.warn("clearLocalDocState error (continuing to leave):", e);
      }
      // Lawyer's persisted room chat only survives while the session is
      // active — explicit "End Session for all" wipes it; "Leave Call"
      // (this same flow with clearChatHistory=false) does not, so the
      // lawyer can rejoin and see it restored. A reload/tab-close never
      // reaches here either (that path is the beforeunload beacon below,
      // which intentionally leaves persisted chat untouched).
      if (clearChatHistory && role === "admin" && room) {
        // Scoped to this account's own rows — an owner can only ever delete
        // the history filed under their own key.
        const ownerKey = resolveRoomChatOwnerKey();
        if (ownerKey) {
          void clearRoomChatHistory(ownerKey, room);
        }
      }
      const path = role === "admin" ? "/admin/dashboard" : "/home";
      navigate(path, { replace: true });
    };

    // Notify backend first so hasLeftRoom is set before unmount (prevents cleanup from also sending leave)
    if (room) {
      leaveRoomFn(room, () => { });
    }
    doNavigate();
  };

  /** "End Session for all" — clears the lawyer's persisted room chat. */
  const handleEndCall = (
    room: string | undefined,
    role: string | null,
    navigate: NavigateFunction,
    clearYjsContent: () => void,
    leaveRoomFn: (room: string, cb: () => void) => void
  ) => performEndCall(true, room, role, navigate, clearYjsContent, leaveRoomFn);

  /** "Leave Call" — same teardown as handleEndCall, but leaves the lawyer's
   * persisted room chat intact so it's there when they rejoin. */
  const handleLeaveCall = (
    room: string | undefined,
    role: string | null,
    navigate: NavigateFunction,
    clearYjsContent: () => void,
    leaveRoomFn: (room: string, cb: () => void) => void
  ) => performEndCall(false, room, role, navigate, clearYjsContent, leaveRoomFn);

  return { handleEndCall, handleLeaveCall };
}
