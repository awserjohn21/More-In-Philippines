import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { Box, IconButton, InputBase, Typography } from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import { WS_URL_YJS } from "../../config/api";

interface Message {
  id: number;
  text: string;
  sender: string;
}

interface ChatSidebarProps {
  userName: string;
  /** True while the Chat tab is the visible one — drives unread bookkeeping.
   *  The panel owns visibility now, so this replaces the old internal isOpen. */
  isActive: boolean;
  onUnreadChange?: (count: number) => void;
}

/** Chat thread for the room panel's Chat tab: Yjs array over WebSocket, sync on
 *  connect, observe for updates. Renders only the thread and composer — the
 *  panel owns the surrounding chrome, tabs, and open/close state. */
const ChatSidebar = ({ userName, isActive, onUnreadChange }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  /** State for the list of chat messages. */
  const [messages, setMessages] = useState<Message[]>([]);
  /** State for the current text input. */
  const [input, setInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  /** Reference to the shared Yjs array containing chat messages. */
  const yArrayRef = useRef<Y.Array<Message> | null>(null);
  const isActiveRef = useRef(isActive);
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

  /** Connects Yjs doc to WebSocket, gets chat array, clears on sync, observes and cleans up on unmount. */
  useEffect(() => {
    if (!room) return;

    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL_YJS, room ?? "default-room", ydoc);
    const yArray = ydoc.getArray<Message>("chat");
    yArrayRef.current = yArray;

    const updateMessages = () => {
      const arr = yArray.toArray().filter(m => m.id >= joinedAtRef.current);
      if (!isActiveRef.current) {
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

  /** Clears unread as soon as the Chat tab becomes the visible one. */
  useEffect(() => {
    isActiveRef.current = isActive;
    if (isActive) setUnreadCount(0);
  }, [isActive]);

  useEffect(() => {
    onUnreadChange?.(unreadCount);
  }, [unreadCount, onUnreadChange]);

  /** Pushes a new message (id, text, sender) to the Yjs chat array and clears input. */
  const sendMessage = () => {
    if (input.trim() && userName.trim() && yArrayRef.current) {
      yArrayRef.current.push([{ id: Date.now(), text: input, sender: userName }]);
      setInput("");
    }
  };

  return (
    <>
      {/* Thread. Own messages sit right-aligned in an accented frame, others read as
          plain left-aligned text — per the room reference. No encryption badge is
          rendered: the reference's "END-TO-END ENCRYPTED" pill is false for this
          transport (plain Yjs over WSS), and the header's "Privileged & confidential"
          already carries the honest claim. */}
      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 1.5, py: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
        {messages.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ textAlign: "center", py: 3 }}>
            No messages yet.
          </Typography>
        ) : (
          messages.map((msg) => {
            const isOwn = msg.sender === userName;
            return (
              <Box key={msg.id} sx={{ display: "flex", flexDirection: "column", alignItems: isOwn ? "flex-end" : "flex-start" }}>
                <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75, mb: 0.25 }}>
                  <Typography variant="caption" sx={{ fontWeight: 600, color: isOwn ? "success.main" : "text.secondary" }}>
                    {isOwn ? "You" : msg.sender}
                  </Typography>
                  {/* `id` is the send-time Date.now(), so it doubles as the timestamp. */}
                  <Typography variant="caption" color="text.disabled" sx={{ fontSize: "0.65rem" }}>
                    {new Date(msg.id).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  </Typography>
                </Box>
                <Box
                  sx={{
                    maxWidth: "85%",
                    px: isOwn ? 1.25 : 0,
                    py: isOwn ? 1 : 0,
                    borderRadius: 1.5,
                    ...(isOwn && {
                      bgcolor: "brand.surfaceRaise",
                      border: "1px solid",
                      borderColor: "divider",
                      borderRightColor: "success.main",
                      borderRightWidth: 2,
                    }),
                  }}
                >
                  <Typography variant="body2" sx={{ color: "text.primary", overflowWrap: "anywhere", lineHeight: 1.5 }}>
                    {msg.text}
                  </Typography>
                </Box>
              </Box>
            );
          })
        )}
      </Box>

      {/* Composer */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          p: 1.25,
          borderTop: "1px solid",
          borderColor: "divider",
          bgcolor: "brand.surface2",
        }}
      >
        <InputBase
          fullWidth
          placeholder="Message the room..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          sx={{
            px: 1.5,
            py: 0.75,
            borderRadius: 1.5,
            bgcolor: "background.paper",
            border: "1px solid",
            borderColor: "divider",
            color: "text.primary",
            fontSize: "0.875rem",
            "&.Mui-focused": { borderColor: "success.main" },
          }}
        />
        <IconButton
          onClick={sendMessage}
          disabled={!input.trim()}
          sx={{
            bgcolor: "success.main",
            color: "success.contrastText",
            borderRadius: 1.5,
            "&:hover": { bgcolor: "success.dark" },
            "&.Mui-disabled": { bgcolor: "brand.surfaceRaise", color: "text.disabled" },
          }}
        >
          <SendIcon fontSize="small" />
        </IconButton>
      </Box>
    </>
  );
};

export default ChatSidebar;
