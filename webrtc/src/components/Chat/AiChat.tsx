import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { useQuillState } from "../States/QuillStates";
import "../css/AiChat.css";

interface Message {
  id: number;
  text: string;
  sender: string;
  quill?: any
}

interface AiChatSidebarProps {
  userName: string;
}

const AiChatSidebar = ({ userName }: AiChatSidebarProps) => {
  const { room } = useParams(); // Reuse `room` param
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isSynced, setIsSynced] = useState(false);
  const yArrayRef = useRef<Y.Array<Message> | null>(null);

  useEffect(() => {
    if (!room) return;

    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider("ws://localhost:1234", room, ydoc);
    const yArray = ydoc.getArray<Message>("ai-chat"); // <--- unique name for AI chat

    yArrayRef.current = yArray;

    provider.on("status", (event: { status: string }) => {
      console.log(`🔌 WebSocket status: ${event.status}`);
    });

    provider.on("sync", (isSyncedFlag: boolean) => {
      console.log("✅ Synced with server:", isSyncedFlag);
      setIsSynced(isSyncedFlag);
      if (isSyncedFlag) {
        console.log("✅ Synced with server, clearing Ai chat...");
        ydoc.transact(() => {
          yArray.delete(0, yArray.length);
        });
      }
    });

    const updateMessages = () => {
      setMessages([...yArray.toArray()]);
    };
    yArray.observe(updateMessages);

    return () => {
      yArray.unobserve(updateMessages);
      provider.disconnect();
      yArrayRef.current = null;
    };
  }, [room]);

  const sendMessage = async () => {
    if (!input.trim() || !userName.trim() || !yArrayRef.current || !isSynced) {
      console.warn("⚠️ Cannot send message yet");
      return;
    }

    
    const quillHTML = useQuillState.getState().selectedQuill;
    const parser = new DOMParser();
    const doc = parser.parseFromString(quillHTML, 'text/html');
    const plainQuill = doc.body.innerText || '';

    const userMessage: Message = {
      id: Date.now(),
      text: `${input}\n\n${plainQuill}`,
      sender: userName,
    };
    yArrayRef.current.push([userMessage]);

    setInput("");

    try {
      const response = await fetch("http://localhost:6969/ai_chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ message: `${input}\n\n${plainQuill}`, model: "gemma3:12b" }),
      }); 

      console.log(`${input}\n\n${plainQuill}`)
      const data = await response.json();

      const aiMessage: Message = {
        id: Date.now() + 1,
        text: data.response,
        sender: "AI",
      };

      useQuillState.setState({selectedQuill: data.response})
      yArrayRef.current.push([aiMessage]);
    } catch (error) {
      console.error("❌ Error fetching AI response:", error);
    }
  };

  return (
    <>
      <button className="aichat-toggle-btn" onClick={() => setIsOpen(!isOpen)}>
        {isOpen ? "Close AI Chat" : "Open AI Chat"}
      </button>

      <div className={`aichat-sidebar ${isOpen ? "open" : ""}`}>
        <div className="aichat-header">
          <h2>AI Chat - Session #{room}</h2>
          <button className="aichat-close-btn" onClick={() => setIsOpen(false)}>✖</button>
        </div>

        <div className="aichat-messages">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`aichat-message ${msg.sender === userName ? "sent" : "received"}`}
            >
              <div className="message-bubble">
                <strong>{msg.sender}:</strong> {msg.text}
              </div>
            </div>
          ))}
        </div>

        <div className="aichat-input-container">
          <input
            type="text"
            className="aichat-input"
            placeholder={isSynced ? "Type a message..." : "Connecting..."}
            value={input}
            disabled={!isSynced}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                sendMessage();
              }
            }}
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
