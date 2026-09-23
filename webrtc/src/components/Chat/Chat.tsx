import { useState, useEffect, useRef, useMemo } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { WS_URL_YJS, ROOM_CHAT_TRANSPORT } from "../../config/api";
import { Box, IconButton, InputBase, Stack, Tooltip, Typography } from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import { downloadBlob } from "../Utils/downloadFile";
import { buildChatTranscript, transcriptFileName } from "../Utils/chatTranscript";
import { useProductName } from "../States/BrandingState";
import "../css/Chat.css";
import { useCallTypes } from "../States/GlobalTypes";
import { useTokenState } from "../States/AuthStates";
import { isMlsSupported } from "../Utils/mlsEngine";
import { convertToHex, DEFAULT_RELAYS } from "../Utils/NostrUtilsGlobal";
import { RoomMlsManager, type RoomChatMessage, type LineStatus } from "../Utils/roomMlsManager";
import { checkRelayHealth } from "../Utils/relayScoring";
import { defaultPool } from "../Utils/mlsTransport";
import { showAlert } from "../Utils/AlertContext";
import type { SimplePool } from "nostr-tools";

interface Message {
  id: string | number;
  text: string;
  sender: string;
  /** Epoch ms, for the exported transcript. Derived per transport — not persisted in the
   *  Yjs array, whose stored shape stays `{id, text, sender}` for back-compatibility. */
  at?: number;
}

interface ChatSidebarProps {
  userName: string;
  /** True while the Chat tab is the visible one — drives unread bookkeeping.
   *  The room panel owns visibility now, so this replaces the old internal isOpen. */
  isActive: boolean;
  onUnreadChange?: (count: number) => void;
  /** `"admin"` for the lawyer/host, matching SessionPage's `?role=` query param.
   *  Only the lawyer's chat is persisted locally across reloads — see
   *  RoomMlsManager's `persistRoomId`. */
  role?: string | null;
}

type EncryptionBadgeStatus = "connecting" | "encrypted" | "degraded" | "unavailable" | "none";

/**
 * Chat thread for the room panel's Chat tab. Renders only the thread and
 * composer — the panel owns the surrounding chrome, tabs, and open/close
 * state (this replaces the old internal isOpen).
 *
 * Transport is chosen via `ROOM_CHAT_TRANSPORT` (`src/config/api.ts`,
 * `VITE_ROOM_CHAT_TRANSPORT`):
 *  - "yjs" (default) — the original shared `Y.Array` over WebSocket. No real
 *    encryption beyond transport TLS; kept working during rollout.
 *  - "mls" — pairwise Marmot/MLS lines fanned out to every other current room
 *    participant (`roomMlsManager.ts`), reusing the same MLS stack as the 1:1
 *    client↔lawyer chat. Genuinely end-to-end encrypted — the backend never
 *    sees plaintext or ciphertext.
 */
const ChatSidebar = ({ userName, isActive, onUnreadChange, role }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  /** State for the list of chat messages (Yjs transport only). */
  const [messages, setMessages] = useState<Message[]>([]);
  /** State for the current text input. */
  const [input, setInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  /** Reference to the shared Yjs array containing chat messages. */
  const yArrayRef = useRef<Y.Array<Message> | null>(null);
  const isActiveRef = useRef(isActive);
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
  const [relayHealthDegraded, setRelayHealthDegraded] = useState(false);
  const prevBadgeStatusRef = useRef<EncryptionBadgeStatus>("none");

  // A white-labelled instance's export should carry the firm's name, not the platform's.
  const productName = useProductName();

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
      if (!isActiveRef.current) {
        const newCount = arr.length - prevMsgLengthRef.current;
        if (newCount > 0) setUnreadCount((c) => c + newCount);
      }
      prevMsgLengthRef.current = arr.length;
      setMessages([...arr]);
    };
    yArray.observeDeep(updateMessages);

    return () => {
      yArray.unobserveDeep(updateMessages);
      provider.disconnect();
      yArrayRef.current = null;
    };
  }, [room]);

  // --- MLS transport: manager lifecycle ---
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls") return;
    const manager = new RoomMlsManager(
      {
        onMessagesChanged: setMlsMessages,
        onStatusChanged: setLineStatuses,
      },
      role === "admin" && room ? room : undefined,
    );
    managerRef.current = manager;
    return () => {
      manager.closeAll();
      managerRef.current = null;
      prevPeerNpubsRef.current = new Set();
    };
  }, [room, role]);

  // --- MLS transport: one-shot relay health check for the fixed room-chat
  // relay list. Report-only — never changes DEFAULT_RELAYS or which relays a
  // line uses; only surfaces the case where every single relay in the list is
  // unreachable (fan-out only needs one shared relay to still work, so a
  // partial outage isn't worth alarming over). The "degraded" verdict this
  // sets isn't permanent for the session -- see the recovery effect below,
  // which clears it as soon as a line actually opens. ---
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls") return;
    let cancelled = false;
    checkRelayHealth(defaultPool() as unknown as SimplePool, DEFAULT_RELAYS).then(({ reachable, unreachable }) => {
      if (cancelled) return;
      console.debug(`[room-chat] relay health: reachable=[${reachable.join(", ")}] unreachable=[${unreachable.join(", ")}]`);
      if (reachable.length === 0) {
        setRelayHealthDegraded(true);
        showAlert("Chat relays are unreachable — messages may not send.", "warning");
      }
    });
    return () => {
      cancelled = true;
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
    if (ROOM_CHAT_TRANSPORT !== "mls") return "none";
    if (!isMlsSupported() || !ownNpub) return "unavailable";
    // Every relay in the fixed list is unreachable — surfaced regardless of
    // line status, since a handshake can look "encrypted" while there's
    // nowhere for its events to actually land.
    if (relayHealthDegraded) return "degraded";
    if (expectedLineCount === 0) return "encrypted"; // alone in the room — nothing to connect to yet
    const openCount = [...lineStatuses.values()].filter((s) => s === "open").length;
    return openCount >= expectedLineCount ? "encrypted" : "connecting";
  }, [ownNpub, expectedLineCount, lineStatuses, relayHealthDegraded]);

  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT === "mls" && prevBadgeStatusRef.current !== encryptionBadgeStatus) {
      console.debug(`[room-chat] badge status: ${prevBadgeStatusRef.current} -> ${encryptionBadgeStatus}`);
      prevBadgeStatusRef.current = encryptionBadgeStatus;
    }
  }, [encryptionBadgeStatus]);

  // A line reaching "open" is proof relays are reachable again (the MLS handshake it just
  // completed needed a real relay round-trip) -- clears the one-shot health check's "degraded"
  // verdict, which otherwise never gets re-evaluated for the rest of the session even after the
  // underlying relay pool's own reconnect logic (mlsTransport.ts) quietly recovers.
  useEffect(() => {
    if (!relayHealthDegraded) return;
    const anyOpen = [...lineStatuses.values()].some((s) => s === "open");
    if (anyOpen) {
      console.debug("[room-chat] a line opened while degraded -- relays recovered, clearing badge");
      setRelayHealthDegraded(false);
    }
  }, [lineStatuses, relayHealthDegraded]);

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
          const parsed = Date.parse(m.created_at);
          return {
            id: m.clientId ?? m.id,
            text: m.body,
            sender: isMine ? userName : hexToDisplayName.get(String(m.sender_user_id)) || "Participant",
            at: Number.isNaN(parsed) ? undefined : parsed,
          };
        })
      : // The Yjs transport mints `id` as `Date.now()` at send time, and `updateMessages`
        // already filters to numeric ids, so it doubles as the timestamp. Guarded anyway:
        // an older client could have pushed a string id.
        messages.map((m) => ({ ...m, at: typeof m.id === "number" ? m.id : undefined }));

  /** The transcript is the lawyer's record to keep, so it is offered to the host only —
   *  same `role === "admin"` test the rest of the room uses for host-only affordances. */
  const isLawyer = role === "admin";

  const handleExportTranscript = () => {
    const exportedAt = new Date();
    const text = buildChatTranscript(
      displayMessages.map((m) => ({ sender: m.sender, text: m.text, at: m.at })),
      { room: room ?? "session", productName, transport: ROOM_CHAT_TRANSPORT === "mls" ? "mls" : "yjs", exportedAt },
    );
    downloadBlob(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      transcriptFileName(room ?? "session", exportedAt, productName),
    );
  };

  return (
    <>
      {/* Thread. The panel owns the chrome, tabs and open/close state, so this
          renders only the conversation and composer. The encryption pill is shown
          only on the MLS transport, where the claim is actually true — on plain
          Yjs over WSS it would be a lie, and the room header's "Privileged &
          confidential" already carries the honest statement. */}
      {(ROOM_CHAT_TRANSPORT === "mls" || isLawyer) && (
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ alignItems: "center", px: 1.5, py: 0.75, borderBottom: "1px solid", borderColor: "divider" }}
        >
          {ROOM_CHAT_TRANSPORT === "mls" && (
            <>
              <LockOutlinedIcon sx={{ fontSize: 14, color: encryptionBadgeStatus === "degraded" ? "warning.main" : "text.disabled" }} />
              <Typography variant="caption" color={encryptionBadgeStatus === "degraded" ? "warning.main" : "text.disabled"}>
                {encryptionBadgeStatus === "encrypted"
                  ? "Encrypted"
                  : encryptionBadgeStatus === "connecting"
                    ? "Connecting…"
                    : encryptionBadgeStatus === "degraded"
                      ? "Degraded network — messages may not send"
                      : "Unavailable"}
              </Typography>
            </>
          )}
          {isLawyer && (
            // Pushed right so it sits clear of the encryption pill on MLS, and sits alone
            // (still right-aligned) on Yjs, where there is no pill.
            <Tooltip
              title={
                displayMessages.length === 0
                  ? "Nothing to save yet"
                  : "Save this chat as a .txt file — it is not kept on the server"
              }
            >
              {/* span: MUI Tooltip needs a mountable child, and a disabled button fires no events. */}
              <span style={{ marginLeft: "auto" }}>
                <IconButton
                  size="small"
                  onClick={handleExportTranscript}
                  disabled={displayMessages.length === 0}
                  aria-label="Save chat transcript"
                  sx={{ color: "text.disabled", "&:hover": { color: "text.primary" } }}
                >
                  <DownloadOutlinedIcon sx={{ fontSize: 16 }} />
                </IconButton>
              </span>
            </Tooltip>
          )}
        </Stack>
      )}

      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 1.5, py: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
        {/* Restored local history (lawyer only) renders immediately, even while
            the live MLS handshake is still in progress — only fall back to the
            full-block "connecting" placeholder when there's truly nothing local
            to show yet. Once connected, the header pill above already covers
            live status, so no separate inline indicator is needed here. */}
        {isConnecting && displayMessages.length === 0 ? (
          <Box sx={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", color: "text.disabled" }} aria-hidden="true">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className="chat-connecting-dot" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </Stack>
            <Typography variant="body2" color="text.disabled" sx={{ mt: 1.5 }}>
              Connecting to chat
            </Typography>
          </Box>
        ) : displayMessages.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ textAlign: "center", py: 3 }}>
            No messages yet.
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
