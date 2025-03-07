import { useNavigate } from "react-router-dom";
import { v4 as uuidv4 } from "uuid";

const Home = () => {
  const navigate = useNavigate();

  const startCall = () => {
    const sessionId = uuidv4(); // Generate a unique session ID
    localStorage.setItem("Session ID", sessionId);
    navigate(`/video-chat/${sessionId}`); // Navigate to the video chat with the session ID
  };

  return (
    <div style={{ textAlign: "center", padding: "20px" }}>
      <h1>📞 Welcome to WebRTC Video Chat</h1>
      <p>Click the button below to start a new call.</p>
      <button onClick={startCall} style={{ fontSize: "20px", padding: "10px 20px" }}>
        Start Video Call
      </button>
    </div>
  );
};

export default Home;
