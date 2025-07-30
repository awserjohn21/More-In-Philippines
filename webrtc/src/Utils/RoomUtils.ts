import { useQuillState } from "../States/QuillStates";
import * as Y from "yjs";

import axios from "axios";

// Only utility, no React hook
export const generateRooms = async (
  setRooms: React.Dispatch<React.SetStateAction<any[]>>
) => {
  try {
    const db_result = await axios.get("http://localhost:6969/db_api/rooms");
    const roomsFromDB = db_result.data;

    const roomsFormatted = roomsFromDB.map((room: any) => ({
      id: room.room_id.toString(),
      roomName: room.room_id.toString(),
      host: room.room_name || "Unknown",
      isActive: room.active,
      userCount: room.user_count,
    }));

    setRooms(roomsFormatted);
  } catch (err) {
    console.error("Error loading rooms from DB:", err);
  }
};

export const joinRoom = async (
  roomId: string,
  navigate: (path: string) => void,
  isAdmin: boolean
) => {
  try {
    await axios.post(`http://localhost:6969/db_api/join_room/${roomId}`);
    if (isAdmin) {
      navigate(`/${roomId}?role=admin`);
    }else{
      navigate(`/${roomId}`);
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
    await axios.post(`http://localhost:6969/db_api/leave_room/${roomId}`);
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