import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import "../css/Chat.css";

interface Message {
  id: number;
  text: string;
  sender: string;
}

interface ChatSidebarProps {
  userName: string;
  onOpenChange?: (isOpen: boolean) => void;
}

/** Chat sidebar for session: Yjs array over WebSocket, sync on connect, observe for updates. */
const ChatSidebar = ({ userName, onOpenChange }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  /** State for the chat sidebar open/closed status. */
  const [isOpen, setIsOpen] = useState(false);
  /** State for the list of chat messages. */
  const [messages, setMessages] = useState<Message[]>([]);
  /** State for the current text input. */
  const [input, setInput] = useState("");
  /** Reference to the shared Yjs array containing chat messages. */
  const yArrayRef = useRef<Y.Array<Message> | null>(null);

  // WebSocket provider (Ensures persistence)

  /** Connects Yjs doc to WebSocket, gets chat array, clears on sync, observes and cleans up on unmount. */
  useEffect(() => {
    if (!room) return;

    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider("ws://localhost:1234", room ?? "default-room", ydoc);
    const yArray = ydoc.getArray<Message>("chat");
    yArrayRef.current = yArray;

    // Wait until the initial sync finishes
    provider.on("sync", (isSynced: boolean) => {
      if (isSynced) {
        console.log("✅ Synced with server, clearing User chat...");
        ydoc.transact(() => {
          yArray.delete(0, yArray.length);
        });
      }
    });

    const updateMessages = () => setMessages([...yArray.toArray()]);
    yArray.observeDeep(updateMessages);

    return () => {
      yArray.unobserve(updateMessages);
      provider.disconnect();
      yArrayRef.current = null;
    };
  }, [room]);

  /** Notifies the parent layout whenever the chat panel opens/closes. */
  useEffect(() => {
    onOpenChange?.(isOpen);
  }, [isOpen, onOpenChange]);

  /** Pushes a new message (id, text, sender) to the Yjs chat array and clears input. */
  const sendMessage = () => {
    if (input.trim() && userName.trim() && yArrayRef.current) {
      yArrayRef.current.push([{ id: Date.now(), text: input, sender: userName }]);
      setInput("");
    }
  };

  return (
    <>
      <button className="chat-toggle-btn" onClick={() => setIsOpen(!isOpen)}>
        {isOpen ? "Close Chat" : "Open Chat"}
      </button>

      <div className={`chat-sidebar ${isOpen ? "open" : ""}`}>
        <div className="chat-header">
          <h2>Chat - Session {room}</h2>
          <button className="chat-close-btn" onClick={() => setIsOpen(false)}>✖</button>
        </div>


        {/* Messages */}
        <div className="chat-messages">
          {messages.map((msg) => (
            <div key={msg.id} className={`chat-message ${msg.sender === userName ? "sent" : "received"}`}>
              <div className="message-bubble">
                <strong>{msg.sender}:</strong> {msg.text}
              </div>
            </div>
          ))}
        </div>

        {/* Message Input */}
        <div className="chat-input-container">
          <input
            type="text"
            className="chat-input"
            placeholder="Type a message..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          />
          <button className="chat-send-btn" onClick={sendMessage}>
            Send
          </button>
        </div>
      </div>
    </>
  );
};

export default ChatSidebar;
