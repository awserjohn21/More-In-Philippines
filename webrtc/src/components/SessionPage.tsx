import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import QuillEditor from "./Quill/QuillEditor";
import VideoConference from "./Video/VideoConference";
// import VideoConference2 from "./Video/VideoConference2";
import AdminSidebar from "./Admin/Sidebar/Sidebar";
import ChatSidebar from "./Chat/Chat";
import AiChatSidebar from "./Chat/AiChat";
import { Container, Row, Col, Modal, Button, Form } from "react-bootstrap";
import { useEndCall } from "./Utils/RoomUtils";
import { leaveRoom } from "./Utils/RoomUtils";
import { useQuillState } from "./States/QuillStates"; 
import { useNavigate } from "react-router-dom";

function SessionPage() {
  const navigate = useNavigate();
  const { room } = useParams();
  const queryParams = new URLSearchParams(window.location.search);
  const role = queryParams.get("role");
  const [showModal, setShowModal] = useState(true);
  const [username, setUsername] = useState("");
  
  const {handleEndCall} = useEndCall();
  const clearYjsContent = useQuillState(state => state.clearYjsContent);

  // If admin, skip modal
  useEffect(() => {
    if (role === "admin") {
      setShowModal(false);
      setUsername("Admin"); // Default name for admin
    }
  }, [role]);

  const EnterSession = () => {
    if (username.trim()) {
      setShowModal(false);
    }
  };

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
          {/* <ChatSidebar userName={username} />
          <AiChatSidebar userName={username} /> */}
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
                <Row className="text-center">
                  <Col>
                  <button onClick={() => handleEndCall(room, role, navigate, clearYjsContent, leaveRoom)} className="btn btn-danger">
                    End Call 
                  </button>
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
