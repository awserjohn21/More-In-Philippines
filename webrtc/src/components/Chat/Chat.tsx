import { useState, useEffect, useRef, useMemo } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { WS_URL_YJS, ROOM_CHAT_TRANSPORT } from "../../config/api";
import { Badge, Button, Box, Stack, Typography } from "@mui/material";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import "../css/Chat.css";
import { useCallTypes } from "../States/GlobalTypes";
import { useTokenState } from "../States/AuthStates";
import { isMlsSupported } from "../Utils/mlsEngine";
import { convertToHex } from "../Utils/NostrUtilsGlobal";
import { RoomMlsManager, type RoomChatMessage, type LineStatus } from "../Utils/roomMlsManager";

interface Message {
  id: string | number;
  text: string;
  sender: string;
}

interface ChatSidebarProps {
  userName: string;
  onOpenChange?: (isOpen: boolean) => void;
  forceOpen?: boolean;
}

type EncryptionBadgeStatus = "connecting" | "encrypted" | "unavailable" | "none";

/**
 * Chat sidebar for session. Transport is chosen via `ROOM_CHAT_TRANSPORT`
 * (`src/config/api.ts`, `VITE_ROOM_CHAT_TRANSPORT`):
 *  - "yjs" (default) — the original shared `Y.Array` over WebSocket. No real
 *    encryption beyond transport TLS; kept working during rollout.
 *  - "mls" — pairwise Marmot/MLS lines fanned out to every other current room
 *    participant (`roomMlsManager.ts`), reusing the same MLS stack as the 1:1
 *    client↔lawyer chat. Genuinely end-to-end encrypted — the backend never
 *    sees plaintext or ciphertext.
 */
const ChatSidebar = ({ userName, onOpenChange, forceOpen }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  /** State for the chat sidebar open/closed status. */
  const [isOpen, setIsOpen] = useState(false);
  /** State for the list of chat messages (Yjs transport only). */
  const [messages, setMessages] = useState<Message[]>([]);
  /** State for the current text input. */
  const [input, setInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  const [badgeAnimKey, setBadgeAnimKey] = useState(0);
  /** Reference to the shared Yjs array containing chat messages. */
  const yArrayRef = useRef<Y.Array<Message> | null>(null);
  const isOpenRef = useRef(false);
  const prevMsgLengthRef = useRef(0);
  /** Timestamp of when this client first joined this room — persisted across refreshes via sessionStorage. Yjs transport only. */
  const joinedAtRef = useRef((() => {
    const key = `chat-joined-${room}`;
    const stored = sessionStorage.getItem(key);
    if (stored) return parseInt(stored, 10);
    const ts = Date.now();
    if (room) sessionStorage.setItem(key, String(ts));
    return ts;
  })());

  // --- MLS room-chat state (used only when ROOM_CHAT_TRANSPORT === "mls") ---
  const participants = useCallTypes((s) => s.participants);
  const participantNpubs = useCallTypes((s) => s.participantNpubs);
  const ownNpub = useTokenState((s) => s.npub);
  const managerRef = useRef<RoomMlsManager | null>(null);
  const prevPeerNpubsRef = useRef<Set<string>>(new Set());
  const [mlsMessages, setMlsMessages] = useState<RoomChatMessage[]>([]);
  const [lineStatuses, setLineStatuses] = useState<Map<string, LineStatus>>(new Map());
  const [expectedLineCount, setExpectedLineCount] = useState(0);
  const prevBadgeStatusRef = useRef<EncryptionBadgeStatus>("none");

  const ownPubkeyHex = useMemo(() => (ownNpub ? convertToHex(ownNpub) : null), [ownNpub]);

  /** Maps each other participant's hex pubkey to their roster display name, for
   * attributing incoming MLS messages (which carry a hex sender, not an npub). */
  const hexToDisplayName = useMemo(() => {
    const map = new Map<string, string>();
    Object.entries(participantNpubs).forEach(([peerId, npub]) => {
      if (!npub) return;
      const hex = convertToHex(npub);
      if (hex) map.set(hex, participants[peerId] || "Participant");
    });
    return map;
  }, [participantNpubs, participants]);

  // Replay the pop+pulse animation sequence on every new message while closed.
  useEffect(() => {
    if (!isOpenRef.current && unreadCount > 0) {
      setBadgeAnimKey((k) => k + 1);
    }
  }, [unreadCount]);

  // --- Yjs transport (default) ---
  // WebSocket provider (Ensures persistence)
  /** Connects Yjs doc to WebSocket, gets chat array, clears on sync, observes and cleans up on unmount. */
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "yjs" || !room) return;

    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL_YJS, room ?? "default-room", ydoc);
    const yArray = ydoc.getArray<Message>("chat");
    yArrayRef.current = yArray;

    const updateMessages = () => {
      const arr = yArray.toArray().filter(m => typeof m.id === "number" && m.id >= joinedAtRef.current);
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

  // --- MLS transport: manager lifecycle ---
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls") return;
    const manager = new RoomMlsManager({
      onMessagesChanged: setMlsMessages,
      onStatusChanged: setLineStatuses,
    });
    managerRef.current = manager;
    return () => {
      manager.closeAll();
      managerRef.current = null;
      prevPeerNpubsRef.current = new Set();
    };
  }, [room]);

  // --- MLS transport: open/close a private line as the room roster's npubs change ---
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls" || !managerRef.current) return;
    const manager = managerRef.current;
    const currentPeerNpubs = new Set(
      Object.values(participantNpubs).filter(
        (npub): npub is string => !!npub && npub !== ownNpub,
      ),
    );
    const prev = prevPeerNpubsRef.current;
    currentPeerNpubs.forEach((npub) => {
      if (!prev.has(npub)) {
        console.debug(`[room-chat] participant joined: ${npub.slice(0, 12)}… -> opening line`);
        manager.openLine(npub);
      }
    });
    prev.forEach((npub) => {
      if (!currentPeerNpubs.has(npub)) {
        console.debug(`[room-chat] participant left: ${npub.slice(0, 12)}… -> closing line`);
        manager.closeLine(npub);
      }
    });
    prevPeerNpubsRef.current = currentPeerNpubs;
    setExpectedLineCount(currentPeerNpubs.size);
  }, [participantNpubs, ownNpub]);

  // --- MLS transport: unread-count tracking (mirrors the Yjs path above) ---
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls") return;
    if (!isOpenRef.current) {
      const newCount = mlsMessages.length - prevMsgLengthRef.current;
      if (newCount > 0) setUnreadCount((c) => c + newCount);
    }
    prevMsgLengthRef.current = mlsMessages.length;
  }, [mlsMessages]);

  useEffect(() => {
    if (forceOpen) setIsOpen(true);
  }, [forceOpen]);

  /** Notifies the parent layout whenever the chat panel opens/closes; resets unread on open. */
  useEffect(() => {
    isOpenRef.current = isOpen;
    onOpenChange?.(isOpen);
    if (isOpen) setUnreadCount(0);
  }, [isOpen, onOpenChange]);

  const encryptionBadgeStatus: EncryptionBadgeStatus = useMemo(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls") return "none";
    if (!isMlsSupported() || !ownNpub) return "unavailable";
    if (expectedLineCount === 0) return "encrypted"; // alone in the room — nothing to connect to yet
    const openCount = [...lineStatuses.values()].filter((s) => s === "open").length;
    return openCount >= expectedLineCount ? "encrypted" : "connecting";
  }, [ownNpub, expectedLineCount, lineStatuses]);

  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT === "mls" && prevBadgeStatusRef.current !== encryptionBadgeStatus) {
      console.debug(`[room-chat] badge status: ${prevBadgeStatusRef.current} -> ${encryptionBadgeStatus}`);
      prevBadgeStatusRef.current = encryptionBadgeStatus;
    }
  }, [encryptionBadgeStatus]);

  /** Pushes a new message to the active transport and clears input. */
  const sendMessage = () => {
    if (!input.trim() || !userName.trim()) return;
    // Defense in depth alongside the input/button `disabled` wiring below —
    // a message sent before the MLS line to the other participant is open
    // would just be queued/dropped by RoomMlsManager with nowhere real to go.
    if (encryptionBadgeStatus === "connecting") return;
    if (ROOM_CHAT_TRANSPORT === "mls") {
      managerRef.current?.sendMessage(input);
    } else if (yArrayRef.current) {
      yArrayRef.current.push([{ id: Date.now(), text: input, sender: userName }]);
    }
    setInput("");
  };

  // The MLS handshake to the other participant hasn't opened yet — sending now
  // would have nowhere real to go, so the input/button are disabled until it
  // resolves to "encrypted" (never true for a solo participant, see the memo
  // above, and never true on the Yjs transport, which has no "connecting" state).
  const isConnecting = encryptionBadgeStatus === "connecting";

  const displayMessages: Message[] =
    ROOM_CHAT_TRANSPORT === "mls"
      ? mlsMessages.map((m) => {
          const isMine = m.sourceNpub === "__self__" || m.sender_user_id === ownPubkeyHex;
          return {
            id: m.clientId ?? m.id,
            text: m.body,
            sender: isMine ? userName : hexToDisplayName.get(String(m.sender_user_id)) || "Participant",
          };
        })
      : messages;

  return (
    <>
      <Box sx={{ position: "fixed", bottom: 20, right: { xs: 16, sm: 20 }, zIndex: 1900 }}>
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
          {ROOM_CHAT_TRANSPORT === "mls" && (
            <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", ml: "auto", mr: 1 }}>
              <LockOutlinedIcon sx={{ fontSize: 14, color: "text.disabled" }} />
              <Typography variant="caption" color="text.disabled">
                {encryptionBadgeStatus === "encrypted"
                  ? "Encrypted"
                  : encryptionBadgeStatus === "connecting"
                    ? "Connecting…"
                    : "Unavailable"}
              </Typography>
            </Stack>
          )}
          <button className="chat-close-btn" onClick={() => setIsOpen(false)}>✖</button>
        </div>


        {/* Messages */}
        <div className="chat-messages">
          {displayMessages.map((msg) => (
            <div key={msg.id} className={`chat-message ${msg.sender === userName ? "sent" : "received"}`}>
              <div className="message-bubble">
                <strong>{msg.sender}:</strong> {msg.text}
              </div>
            </div>
          ))}
          {isConnecting && (
            <div className="chat-connecting-center">
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", color: "text.disabled" }} aria-hidden="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className="chat-connecting-dot" style={{ animationDelay: `${i * 0.15}s` }} />
                ))}
              </Stack>
              <Typography variant="body2" color="text.disabled" sx={{ mt: 1.5 }}>
                Connecting to chat
              </Typography>
            </div>
          )}
        </div>

        {/* Message Input */}
        <div className="chat-input-container">
          <input
            type="text"
            className="chat-input"
            placeholder={isConnecting ? "Connecting to chat…" : "Type a message..."}
            value={input}
            disabled={isConnecting}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          />
          <button className="chat-send-btn" onClick={sendMessage} disabled={isConnecting || !input.trim() || !userName.trim()}>
            Send
          </button>
        </div>
      </div>
    </>
  );
};

export default ChatSidebar;
