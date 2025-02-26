import { useParams } from "react-router-dom";
import QuillEditor from "./QuillEditor";
import VideoConference from "./VideoConference";
import ChatSidebar from "./Chat"; 
import AiChatSidebar from "./AiChat";
import "./css/SessionPage.css";

function SessionPage() {
  const { sessionKey } = useParams();

  return (
    <div className="session-page">
      <h1>Session Page</h1>
      <p>Welcome to session: <strong>#{sessionKey}</strong></p>

      <div className="session-container">
        <div className="editor-container">
          <QuillEditor />
        </div>

        <div className="video-container">
          <VideoConference sessionKey={sessionKey || ""} />
        </div>
      </div>

      {/* ChatSidebar at the Root Level */}
      <ChatSidebar />
      <AiChatSidebar />
    </div>
  );
}

export default SessionPage;
