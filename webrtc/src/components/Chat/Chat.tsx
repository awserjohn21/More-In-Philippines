import { useState, useEffect, useRef, useMemo } from "react";
import { useParams } from "react-router-dom";
import { Box, IconButton, InputBase, Stack, Typography } from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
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
  /** True while the Chat tab is the visible one — drives unread bookkeeping.
   *  The room panel owns visibility now, so this replaces the old internal isOpen. */
  isActive: boolean;
  onUnreadChange?: (count: number) => void;
}

type EncryptionBadgeStatus = "connecting" | "encrypted" | "unavailable";

/** Chat thread for the room panel's Chat tab: pairwise Marmot/MLS lines fanned
 *  out to every other current room participant (`roomMlsManager.ts`), reusing
 *  the same MLS stack as the 1:1 client↔lawyer chat — genuinely end-to-end
 *  encrypted, the backend never sees plaintext or ciphertext. The panel owns
 *  the surrounding chrome, tabs, and open/close state; this renders only the
 *  thread and composer. */
const ChatSidebar = ({ userName, isActive, onUnreadChange }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  const [input, setInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  const isActiveRef = useRef(isActive);
  const prevMsgLengthRef = useRef(0);

  const participants = useCallTypes((s) => s.participants);
  const participantNpubs = useCallTypes((s) => s.participantNpubs);
  const ownNpub = useTokenState((s) => s.npub);
  const managerRef = useRef<RoomMlsManager | null>(null);
  const prevPeerNpubsRef = useRef<Set<string>>(new Set());
  const [mlsMessages, setMlsMessages] = useState<RoomChatMessage[]>([]);
  const [lineStatuses, setLineStatuses] = useState<Map<string, LineStatus>>(new Map());
  const [expectedLineCount, setExpectedLineCount] = useState(0);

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

  /** Manager lifecycle: one per room. */
  useEffect(() => {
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

  /** Opens/closes a private line as the room roster's npubs change. */
  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;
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

  /** Unread-count tracking while the Chat tab isn't the visible one. */
  useEffect(() => {
    if (!isActiveRef.current) {
      const newCount = mlsMessages.length - prevMsgLengthRef.current;
      if (newCount > 0) setUnreadCount((c) => c + newCount);
    }
    prevMsgLengthRef.current = mlsMessages.length;
  }, [mlsMessages]);

  /** Clears unread as soon as the Chat tab becomes the visible one. */
  useEffect(() => {
    isActiveRef.current = isActive;
    if (isActive) setUnreadCount(0);
  }, [isActive]);

  /** Publishes the count so the panel can render its tab badge. */
  useEffect(() => {
    onUnreadChange?.(unreadCount);
  }, [unreadCount, onUnreadChange]);

  const encryptionBadgeStatus: EncryptionBadgeStatus = useMemo(() => {
    if (!isMlsSupported() || !ownNpub) return "unavailable";
    if (expectedLineCount === 0) return "encrypted"; // alone in the room — nothing to connect to yet
    const openCount = [...lineStatuses.values()].filter((s) => s === "open").length;
    return openCount >= expectedLineCount ? "encrypted" : "connecting";
  }, [ownNpub, expectedLineCount, lineStatuses]);

  // The MLS handshake to the other participant hasn't opened yet — sending now
  // would have nowhere real to go, so the input/button are disabled until it
  // resolves to "encrypted" (never true for a solo participant, see the memo
  // above).
  const isConnecting = encryptionBadgeStatus === "connecting";

  /** Pushes a new message down every open MLS line and clears input. */
  const sendMessage = () => {
    if (!input.trim() || !userName.trim() || isConnecting) return;
    managerRef.current?.sendMessage(input);
    setInput("");
  };

  const displayMessages: Message[] = mlsMessages.map((m) => {
    const isMine = m.sourceNpub === "__self__" || m.sender_user_id === ownPubkeyHex;
    return {
      id: m.clientId ?? m.id,
      text: m.body,
      sender: isMine ? userName : hexToDisplayName.get(String(m.sender_user_id)) || "Participant",
    };
  });

  return (
    <>
      {/* Encryption status row. */}
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ alignItems: "center", px: 1.5, py: 1, borderBottom: "1px solid", borderColor: "divider" }}
      >
        <LockOutlinedIcon sx={{ fontSize: 14, color: "text.disabled" }} />
        <Typography variant="caption" color="text.disabled">
          {encryptionBadgeStatus === "encrypted"
            ? "Encrypted"
            : encryptionBadgeStatus === "connecting"
              ? "Connecting…"
              : "Unavailable"}
        </Typography>
      </Stack>

      {/* Thread. Own messages sit right-aligned in an accented frame, others read as
          plain left-aligned text — per the room reference. */}
      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 1.5, py: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
        {displayMessages.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ textAlign: "center", py: 3 }}>
            {isConnecting ? "Connecting to chat…" : "No messages yet."}
          </Typography>
        ) : (
          displayMessages.map((msg) => {
            const isOwn = msg.sender === userName;
            return (
              <Box key={msg.id} sx={{ display: "flex", flexDirection: "column", alignItems: isOwn ? "flex-end" : "flex-start" }}>
                <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75, mb: 0.25 }}>
                  <Typography variant="caption" sx={{ fontWeight: 600, color: isOwn ? "success.main" : "text.secondary" }}>
                    {isOwn ? "You" : msg.sender}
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
          placeholder={isConnecting ? "Connecting to chat…" : "Message the room..."}
          value={input}
          disabled={isConnecting}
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
          disabled={isConnecting || !input.trim() || !userName.trim()}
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
