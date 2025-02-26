import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import "./css/AiChat.css";

interface Message {
  id: number;
  text: string;
  sender: string;
}

const AiChatSidebar: React.FC = () => {
  const { sessionKey } = useParams(); 
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [username, setUsername] = useState("");
  const [socket, setSocket] = useState<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket("ws://127.0.0.1:6969/chat");

    ws.onopen = () => console.log("Connected to Rust WebSocket Server");

    ws.onmessage = (event) => {
      const msg: Message = JSON.parse(event.data);
      setMessages((prev) => [...prev, msg]);
    };

    ws.onclose = () => console.log("Disconnected from WebSocket Server");

    setSocket(ws);

    return () => ws.close();
  }, []);

  const sendMessage = () => {
    if (input.trim() && username.trim() && socket) {
      const message: Message = {
        id: Date.now(),
        text: input,
        sender: username,
      };

      socket.send(JSON.stringify(message));
      setMessages((prev) => [...prev, message]);
      setInput("");
    }
  };

  return (
    <>
      <button className="aichat-toggle-btn" onClick={() => setIsOpen(!isOpen)}>
        {isOpen ? "Close AI Chat" : "Open AI Chat"}
      </button>

      <div className={`aichat-sidebar ${isOpen ? "open" : ""}`}>
        <div className="aichat-header">
          <h2>AI Chat - Session #{sessionKey}</h2>
          <button className="aichat-close-btn" onClick={() => setIsOpen(false)}>✖</button>
        </div>

        {/* Username Input */}
        <div className="chat-username">
          <input
            type="text"
            placeholder="Enter your name..."
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>

        {/* Messages */}
        <div className="aichat-messages">
          {messages.map((msg) => (
            <div key={msg.id} className={`aichat-message ${msg.sender === username ? "sent" : "received"}`}>
              <div className="message-bubble">
                <strong>{msg.sender}:</strong> {msg.text}
              </div>
            </div>
          ))}
        </div>

        {/* Message Input */}
        <div className="aichat-input-container">
          <input
            type="text"
            className="aichat-input"
            placeholder="Type a message..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          />
          <button className="aichat-send-btn" onClick={sendMessage}>
            Send
          </button>
        </div>
      </div>
    </>
  );
};

export default AiChatSidebar;
