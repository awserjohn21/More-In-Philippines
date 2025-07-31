import { useParams } from "react-router-dom";
import QuillEditor from "./Quill/QuillEditor";
import VideoConference from "./Video/VideoConference";
import AdminSidebar from "./Admin/Sidebar/Sidebar";


// import ChatSidebar from "./Chat"; 
// import AiChatSidebar from "./AiChat";
// import "./css/SessionPage.css";
import { Container, Row, Col } from "react-bootstrap";

function SessionPage() {
  const { room } = useParams();
  const queryParams = new URLSearchParams(window.location.search);
  const role = queryParams.get("role");
  
  return (
    <Container fluid>
      {role === "admin" && <AdminSidebar />}
      <Row className="pt-3">
        <Col md={6}>
          <h1>Session Room <span className="badge bg-primary fs-6">Room: {room}</span></h1>
          <QuillEditor/>
        </Col>
        <Col md={6}>
        <VideoConference/>
        </Col>
      </Row>
    </Container>
  );
}

export default SessionPage;
