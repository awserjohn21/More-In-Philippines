import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Container, Row, Col, Modal, Button, Form } from "react-bootstrap";

import QuillEditor from "./Quill/QuillEditor";
import VideoConference from "./Video/VideoConference";
import AdminSidebar from "./Admin/Sidebar/Sidebar";
import ChatSidebar from "./Chat/Chat";

import { useEndCall, leaveRoomBeacon, leaveRoom, joinRoom } from "./Utils/RoomUtils";
import { useQuillState } from "./States/QuillStates";

function SessionPage() {
  const navigate = useNavigate();
  const { room } = useParams();
  const queryParams = new URLSearchParams(window.location.search);
  const role = queryParams.get("role");

  const [showModal, setShowModal] = useState(true);
  const [username, setUsername] = useState("");

  const hasJoinedCall = useRef(false);
  const hasJoinedRoom = useRef(false);
  const hasCalledJoinApi = useRef(false); // True only after join_room API succeeded (not set for admin)
  const hasLeftRoom = useRef(false); // Prevent multiple leave calls

  const { handleEndCall } = useEndCall();
  const clearYjsContent = useQuillState((state) => state.clearYjsContent);

  // Ensure we only call leave API if we actually joined via the API (avoids admin decrementing without having joined).
  const leaveRoomOnce = (roomId: string, onSuccess: () => void) => {
    if (hasLeftRoom.current) return;
    hasLeftRoom.current = true;
    if (hasCalledJoinApi.current) {
      leaveRoom(roomId, onSuccess);
    } else {
      onSuccess();
    }
  };

  // Skip modal for admin
  useEffect(() => {
    if (role === "admin") {
      setUsername("Admin");
      setShowModal(false);
      hasJoinedCall.current = true;
      hasJoinedRoom.current = true;
    }
  }, [role]);


  const EnterSession = async () => {
    if (!username.trim() || !room) return;

    setShowModal(false);

    if (!hasJoinedRoom.current) {
      try {
        await joinRoom(room);
        hasJoinedRoom.current = true;
        hasJoinedCall.current = true; // for leaveRoomBeacon
        hasCalledJoinApi.current = true; // so we call leave_room when leaving
      } catch (err) {
        console.error("Failed to join room:", err);
      }
    }
  };

  // Automatic leave on tab close / refresh / back button / component unmount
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

    // Handle browser back button navigation
    const handlePopState = () => {
      handleLeave();
    };
    window.addEventListener("popstate", handlePopState);

    // Cleanup: remove listeners and call handleLeave on component unmount
    return () => {
      handleLeave(); // Ensure we leave the room when component unmounts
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
        <Container fluid>
          <ChatSidebar userName={username} />
          {role === "admin" && <AdminSidebar />}
          <Row className="pt-3">
            <Col md={6}>
              <h1>
                Session Room{" "}
                <span className="badge bg-primary fs-6">Room: {room}</span>
              </h1>
              <p className="text-muted">You are: {username}</p>
              <QuillEditor />
            </Col>
            <Col md={6}>
              <VideoConference />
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
