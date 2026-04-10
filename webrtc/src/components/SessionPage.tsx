import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Container, Row, Col, Modal, Button, Form } from "react-bootstrap";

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
 * Main session page: name entry modal, collaborative Quill editor, video conference, and chat.
 * Handles join/leave room lifecycle and admin vs participant behavior.
 */
function SessionPage() {
  const navigate = useNavigate();
  const { room } = useParams();
  const queryParams = new URLSearchParams(window.location.search);
  const role = queryParams.get("role");
  const authContext = useTokenState((state) => state.authContext);
  const initialUsername = role === "admin" ? "Admin" : readStoredUserName(room);

  /** State for the name entry modal visibility. */
  const [showModal, setShowModal] = useState(role !== "admin" && !initialUsername);
  /** State for the user's display name. */
  const [username, setUsername] = useState(initialUsername);
  /** Whether the right-side chat panel is currently open. */
  const [isChatOpen, setIsChatOpen] = useState(false);

  const hasJoinedCall = useRef(false);
  const hasJoinedRoom = useRef(false);
  const hasCalledJoinApi = useRef(false); // True only after join_room API succeeded (not set for admin)
  const hasLeftRoom = useRef(false); // Prevent multiple leave calls

  const { handleEndCall } = useEndCall();
  const clearYjsContent = useQuillState((state) => state.clearYjsContent);

  /** Joins a room once and marks refs used by leave flows. */
  const joinSessionOnce = async (roomId: string) => {
    if (hasJoinedRoom.current) return;
    await joinRoom(roomId);
    hasJoinedRoom.current = true;
    hasJoinedCall.current = true; // for leaveRoomBeacon
    hasCalledJoinApi.current = true; // so we call leave_room when leaving
    hasLeftRoom.current = false;
  };

  /** Calls leaveRoom API only if this user joined via join_room API, then runs onSuccess. Prevents duplicate or admin-only leave. */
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

  /** Skip name modal and mark admin as already joined. */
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

  /** Restores saved participant identity per room after refresh/navigation. */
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

  /** Automatically re-joins the room when a stored participant identity exists. */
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


  /** Enters the session: hides modal, joins room via API if not already joined. */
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

  /** Sends leave beacon on beforeunload/pagehide/popstate and on unmount; only if user joined via API. */
  useEffect(() => {
    const handleLeave = () => {
      if (hasJoinedCall.current && hasCalledJoinApi.current && room && !hasLeftRoom.current) {
        hasLeftRoom.current = true; // Mark as left to prevent duplicate calls
        leaveRoomBeacon(room); // beacon, no callback
      }
    };

    // Handle page refresh/close (traditional)
    window.addEventListener("beforeunload", handleLeave);

    // Handle page hide (more reliable, especially on mobile)
    window.addEventListener("pagehide", handleLeave);

    /** Fires leave beacon when user navigates back. */
    const handlePopState = () => {
      handleLeave();
    };
    window.addEventListener("popstate", handlePopState);

    // Cleanup: remove listeners and call handleLeave on component unmount
    return () => {
      /** Ensures the user leaves the room when the component is destroyed. */
      handleLeave();
      window.removeEventListener("beforeunload", handleLeave);
      window.removeEventListener("pagehide", handleLeave);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [room]);

  return (
    <>
      {/* Name Entry Modal */}
      {role !== "admin" && (
        <Modal show={showModal} backdrop="static" keyboard={false} centered>
          <Modal.Header>
            <Modal.Title>Enter Your Name</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <Form.Control
              type="text"
              placeholder="Your name..."
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && EnterSession()}
            />
          </Modal.Body>
          <Modal.Footer>
            <Button variant="primary" onClick={EnterSession}>
              Join Session
            </Button>
          </Modal.Footer>
        </Modal>
      )}

      {!showModal && (
        <Container fluid className={`session-shell ${isChatOpen ? "session-shell--chat-open" : ""}`}>
          <ChatSidebar userName={username} onOpenChange={setIsChatOpen} />
          {role === "admin" && <AdminSidebar />}
          <Row className="pt-3 session-main-row">
            <Col lg={7} className="session-editor-col">
              <h1>
                Session Room{" "}
                <span className="badge bg-primary fs-6">Room: {room}</span>
              </h1>
              <p className="text-muted">You are: {username}</p>
              <QuillEditor />
            </Col>
            <Col lg={5} className="session-video-col">
              <VideoConference displayName={username} />
              <Row className="text-center pt-3">
                <Col>
                  <Button
                    variant="danger"
                    onClick={() =>
                      handleEndCall(
                        room,
                        role,
                        navigate,
                        clearYjsContent,
                        leaveRoomOnce
                      )
                    }
                  >
                    End Call
                  </Button>
                </Col>
              </Row>
            </Col>
          </Row>
        </Container>
      )}
    </>
  );
}

export default SessionPage;
