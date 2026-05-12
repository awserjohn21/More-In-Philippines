import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { WS_URL_YJS } from "../../config/api";
import { Badge, Button, Box } from "@mui/material";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import "../css/Chat.css";

interface Message {
  id: number;
  text: string;
  sender: string;
}

interface ChatSidebarProps {
  userName: string;
  onOpenChange?: (isOpen: boolean) => void;
  forceOpen?: boolean;
}

/** Chat sidebar for session: Yjs array over WebSocket, sync on connect, observe for updates. */
const ChatSidebar = ({ userName, onOpenChange, forceOpen }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  /** State for the chat sidebar open/closed status. */
  const [isOpen, setIsOpen] = useState(false);
  /** State for the list of chat messages. */
  const [messages, setMessages] = useState<Message[]>([]);
  /** State for the current text input. */
  const [input, setInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  const [badgeAnimKey, setBadgeAnimKey] = useState(0);
  /** Reference to the shared Yjs array containing chat messages. */
  const yArrayRef = useRef<Y.Array<Message> | null>(null);
  const isOpenRef = useRef(false);
  const prevMsgLengthRef = useRef(0);
  /** Timestamp of when this client first joined this room — persisted across refreshes via sessionStorage. */
  const joinedAtRef = useRef((() => {
    const key = `chat-joined-${room}`;
    const stored = sessionStorage.getItem(key);
    if (stored) return parseInt(stored, 10);
    const ts = Date.now();
    if (room) sessionStorage.setItem(key, String(ts));
    return ts;
  })());

  // Replay the pop+pulse animation sequence on every new message while closed.
  useEffect(() => {
    if (!isOpenRef.current && unreadCount > 0) {
      setBadgeAnimKey((k) => k + 1);
    }
  }, [unreadCount]);

  // WebSocket provider (Ensures persistence)

  /** Connects Yjs doc to WebSocket, gets chat array, clears on sync, observes and cleans up on unmount. */
  useEffect(() => {
    if (!room) return;

    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL_YJS, room ?? "default-room", ydoc);
    const yArray = ydoc.getArray<Message>("chat");
    yArrayRef.current = yArray;

    const updateMessages = () => {
      const arr = yArray.toArray().filter(m => m.id >= joinedAtRef.current);
      if (!isOpenRef.current) {
        const newCount = arr.length - prevMsgLengthRef.current;
        if (newCount > 0) setUnreadCount((c) => c + newCount);
      }
      prevMsgLengthRef.current = arr.length;
      setMessages([...arr]);
    };
    yArray.observeDeep(updateMessages);

    return () => {
      yArray.unobserve(updateMessages);
      provider.disconnect();
      yArrayRef.current = null;
    };
  }, [room]);

  useEffect(() => {
    if (forceOpen) setIsOpen(true);
  }, [forceOpen]);

  /** Notifies the parent layout whenever the chat panel opens/closes; resets unread on open. */
  useEffect(() => {
    isOpenRef.current = isOpen;
    onOpenChange?.(isOpen);
    if (isOpen) setUnreadCount(0);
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
      <Box sx={{ position: "fixed", bottom: { xs: 14, sm: 20 }, right: { xs: 14, sm: 20 }, zIndex: 1900 }}>
        <Badge
          key={badgeAnimKey}
          badgeContent={!isOpen ? unreadCount : 0}
          max={99}
          color="error"
          anchorOrigin={{ vertical: "top", horizontal: "right" }}
          sx={{
            "& .MuiBadge-badge": {
              fontSize: "0.7rem",
              fontWeight: 700,
              minWidth: 20,
              height: 20,
              // Pop plays once on arrival, then pulse loops continuously.
              animation: !isOpen && unreadCount > 0
                ? "badge-pop 0.35s ease-out, badge-pulse 1.8s 0.35s infinite"
                : "none",
              "@media (prefers-reduced-motion: reduce)": { animation: "none" },
            },
          }}
        >
          {/* Box wrapper prevents MuiButton's overflow:hidden from clipping the Badge dot */}
          <Box sx={{ display: "inline-flex" }}>
            <Button
              variant="contained"
              startIcon={<ChatBubbleOutlineIcon />}
              onClick={() => setIsOpen(!isOpen)}
              sx={{
                borderRadius: "50px",
                px: 2,
                py: 1.25,
                boxShadow: "0 4px 10px rgba(0,0,0,0.15)",
                "&:hover": { boxShadow: "0 6px 16px rgba(0,0,0,0.2)" },
              }}
            >
              {isOpen ? "Close Chat" : "Open Chat"}
            </Button>
          </Box>
        </Badge>
      </Box>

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
