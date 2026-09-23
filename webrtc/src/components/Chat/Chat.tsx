import { useState, useEffect, useRef, useMemo } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { ROOM_CHAT_TRANSPORT } from "../../config/api";
import { Box, IconButton, InputBase, Stack, Tooltip, Typography } from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import NetworkCheckIcon from "@mui/icons-material/NetworkCheck";
import ChatDiagPanel from "./ChatDiagPanel";
import { useChatDiagToggle } from "./chatDiagVisibility";
import "../css/Chat.css";
import { useCallTypes } from "../States/GlobalTypes";
import { useTokenState } from "../States/AuthStates";
import { isMlsSupported } from "../Utils/mlsEngine";
import { convertToHex, DEFAULT_RELAYS } from "../Utils/NostrUtilsGlobal";
import { RoomMlsManager, MAX_LINES, type RoomChatMessage, type LineStatus } from "../Utils/roomMlsManager";
import { checkRelayHealth } from "../Utils/relayScoring";
import { resolveRoomChatOwnerKey } from "../Utils/roomChatCache";
import { defaultPool } from "../Utils/mlsTransport";
import { showAlert } from "../Utils/AlertContext";
import { createAuthedProvider } from "../Utils/yjsProvider";
import type { SimplePool } from "nostr-tools";

interface Message {
  id: string | number;
  text: string;
  sender: string;
  /** Whether the local user wrote this. Carried explicitly rather than
   * re-derived from `sender`: display names are free text and not unique
   * (every admin without a Nostr profile name falls back to "Admin"), so
   * comparing them attributed a namesake's messages to you as "You". */
  isMine: boolean;
  /** Yjs transport only: stable author id, used to decide `isMine` without
   * relying on the display name. Absent on messages written before this
   * existed, which fall back to the old name comparison. */
  senderId?: string;
  /** Yjs transport only: when this message was sent, for the join-cutoff filter below.
   * Kept separate from `id` so `id` is free to be a collision-proof React key -- two
   * participants sending in the same millisecond (or one rapid double-send) would
   * otherwise mint the same `Date.now()` value for both `id` and this filter's cutoff
   * comparison, and a duplicate React key can make two distinct bubbles reconcile into
   * one, rendering the wrong sender's name against a body. */
  ts?: number;
}

/** What actually goes into the shared `Y.Array`. `isMine` is a per-viewer
 * verdict, never part of the shared document — every participant reads the
 * same row and decides it for themselves from `senderId`. */
type WireMessage = Omit<Message, "isMine">;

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
  /** Namespaces the Yjs doc to one session, same as QuillEditor's identical prop --
   *  the "yjs" transport connects to the room's shared `<room>-<epoch>` doc, which the
   *  server bumps on session end so a new consultation doesn't inherit stale chat. */
  sessionEpoch: number;
}

type EncryptionBadgeStatus =
  | "connecting"
  | "encrypted"
  /** Some lines are up and some aren't — still sendable to whoever is reachable. */
  | "partial"
  /** Lines exist but none is open and none is still trying. Nothing to send to. */
  | "unreachable"
  | "degraded"
  | "unavailable"
  | "none";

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
const ChatSidebar = ({ userName, isActive, onUnreadChange, role, sessionEpoch }: ChatSidebarProps) => {
  const { room } = useParams(); // Get session key from URL
  /** State for the list of chat messages (Yjs transport only). */
  const [messages, setMessages] = useState<WireMessage[]>([]);
  /** State for the current text input. */
  const [input, setInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  /** Reference to the shared Yjs array containing chat messages. */
  const yArrayRef = useRef<Y.Array<WireMessage> | null>(null);
  const isActiveRef = useRef(isActive);
  const prevMsgLengthRef = useRef(0);
  /** The scrollable message list, so it can be kept pinned to the newest message. */
  const threadRef = useRef<HTMLDivElement>(null);
  /** Timestamp of when this client first joined this room — persisted across refreshes via sessionStorage. Yjs transport only. */
  const joinedAtRef = useRef((() => {
    const key = `chat-joined-${room}`;
    const stored = sessionStorage.getItem(key);
    if (stored) return parseInt(stored, 10);
    const ts = Date.now();
    if (room) sessionStorage.setItem(key, String(ts));
    return ts;
  })());
  /** Stable author id for this participant on the Yjs transport, which carries
   * no pubkey on a message. Persisted per room the same way as the join cutoff
   * above so it survives a refresh, keeping earlier own messages recognisable. */
  const ownSenderIdRef = useRef((() => {
    const key = `chat-sender-${room}`;
    const stored = sessionStorage.getItem(key);
    if (stored) return stored;
    const id = crypto.randomUUID();
    if (room) sessionStorage.setItem(key, id);
    return id;
  })());

  // --- MLS room-chat state (used only when ROOM_CHAT_TRANSPORT === "mls") ---
  const participants = useCallTypes((s) => s.participants);
  const participantNpubs = useCallTypes((s) => s.participantNpubs);
  const localPeerId = useCallTypes((s) => s.localPeerId);
  const ownNpub = useTokenState((s) => s.npub);
  const managerRef = useRef<RoomMlsManager | null>(null);
  const prevPeerNpubsRef = useRef<Set<string>>(new Set());
  const [mlsMessages, setMlsMessages] = useState<RoomChatMessage[]>([]);
  const [lineStatuses, setLineStatuses] = useState<Map<string, LineStatus>>(new Map());
  const [expectedLineCount, setExpectedLineCount] = useState(0);
  const [relayHealthDegraded, setRelayHealthDegraded] = useState(false);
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

  /**
   * Every OTHER participant's npub — who we must have an open line to.
   *
   * Self is excluded three ways on purpose. `ownNpub` alone is not enough: it
   * comes from the in-memory auth store, which is empty after a hard reload
   * until an async token refresh lands, so during that window we would fail to
   * recognise ourselves and open an MLS line to our own account — a phantom
   * peer that, under all-peers gating, we would then have to "connect" to
   * before being allowed to send. `ownRoomHex` is derived synchronously from
   * the stored account key and is therefore always available; `localPeerId`
   * catches the case where our roster entry carries no npub at all.
   */
  const ownRoomHex = useMemo(() => resolveRoomChatOwnerKey(), []);
  const peerNpubs = useMemo(() => {
    const out = new Set<string>();
    Object.entries(participantNpubs).forEach(([peerId, npub]) => {
      if (!npub || peerId === localPeerId || npub === ownNpub) return;
      const hex = convertToHex(npub);
      if (ownRoomHex && hex === ownRoomHex) return;
      out.add(npub);
    });
    return out;
  }, [participantNpubs, ownNpub, ownRoomHex, localPeerId]);

  /** Roster display name by npub, for naming who a blocked composer is waiting on. */
  const npubToDisplayName = useMemo(() => {
    const map = new Map<string, string>();
    Object.entries(participantNpubs).forEach(([peerId, npub]) => {
      if (npub) map.set(npub, participants[peerId] || "Participant");
    });
    return map;
  }, [participantNpubs, participants]);

  // --- Yjs transport (default) ---
  // WebSocket provider (Ensures persistence)
  /** Connects Yjs doc to WebSocket, gets chat array, clears on sync, observes and cleans up on unmount. */
  useEffect(() => {
    if (ROOM_CHAT_TRANSPORT !== "yjs" || !room) return;

    const ydoc = new Y.Doc();
    // Same room doc QuillEditor connects to (`<room>-<epoch>`) -- the server's own docs
    // describe it as intentionally shared: chat, the document list, and the editor all
    // live in one Yjs doc, under different keys ("chat" here). Connecting with the bare
    // room id (as this used to) doesn't match the server's required `<roomId>-<epoch>`
    // doc-name format and gets rejected before authentication is even checked.
    const provider = createAuthedProvider(`${room}-${sessionEpoch}`, ydoc);
    const yArray = ydoc.getArray<WireMessage>("chat");
    yArrayRef.current = yArray;

    const updateMessages = () => {
      const arr = yArray.toArray().filter(m => typeof m.ts === "number" && m.ts >= joinedAtRef.current);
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
  }, [room, sessionEpoch]);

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
    const currentPeerNpubs = peerNpubs;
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
    // Clamped to what the manager will actually open: a roster larger than the
    // line budget (a ghost participant is enough) would otherwise set a target
    // that can never be reached, leaving the composer disabled forever.
    setExpectedLineCount(Math.min(currentPeerNpubs.size, MAX_LINES));
  }, [peerNpubs]);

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
    const statuses = [...lineStatuses.values()];
    const openCount = statuses.filter((s) => s === "open").length;
    if (openCount >= expectedLineCount) return "encrypted";
    // At least one line up is enough to hold a conversation. Requiring ALL of
    // them meant a single unreachable participant blocked chat with everyone
    // else for the rest of the session.
    if (openCount > 0) return "partial";
    return statuses.some((s) => s === "connecting") ? "connecting" : "unreachable";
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

  const isConnecting = encryptionBadgeStatus === "connecting";
  const isUnreachable = encryptionBadgeStatus === "unreachable";
  // Sending requires EVERY participant to be connected, not merely one. A
  // message that reaches some of the room and not the rest is the wrong failure
  // for privileged conversation: the sender believes the room has seen it. Made
  // safe to enforce by the two guards that keep a target reachable —
  // `expectedLineCount` is clamped to MAX_LINES, and a line that errors is
  // reported as failed instead of sitting on "connecting" forever — plus
  // `waitingLabel` below, so a blocked composer always says what would unblock it.
  const canCompose = encryptionBadgeStatus !== "partial" && !isConnecting && !isUnreachable;

  /** Participants we don't yet have an open line to, by display name. */
  const waitingFor = useMemo(() => {
    if (ROOM_CHAT_TRANSPORT !== "mls") return [];
    return [...peerNpubs]
      .filter((npub) => lineStatuses.get(npub) !== "open")
      .map((npub) => npubToDisplayName.get(npub) || `${npub.slice(0, 12)}…`);
  }, [peerNpubs, lineStatuses, npubToDisplayName]);

  const { visible: diagVisible, toggle: toggleDiag } = useChatDiagToggle();

  /** Peers the diagnostics panel reports on, in roster order. */
  const diagPeers = useMemo(
    () => [...peerNpubs].map((npub) => ({ npub, label: npubToDisplayName.get(npub) || `${npub.slice(0, 12)}…` })),
    [peerNpubs, npubToDisplayName],
  );

  const waitingLabel =
    waitingFor.length === 0
      ? null
      : waitingFor.length === 1
        ? `Waiting for ${waitingFor[0]} to connect`
        : `Waiting for ${waitingFor[0]} and ${waitingFor.length - 1} other${waitingFor.length > 2 ? "s" : ""} to connect`;

  /** Pushes a new message to the active transport and clears input. */
  const sendMessage = () => {
    if (!input.trim() || !userName.trim()) return;
    // Defense in depth alongside the input/button `disabled` wiring below —
    // a message sent with no open line would just be queued/dropped by
    // RoomMlsManager with nowhere real to go.
    if (!canCompose) return;
    if (ROOM_CHAT_TRANSPORT === "mls") {
      managerRef.current?.sendMessage(input);
    } else if (yArrayRef.current) {
      yArrayRef.current.push([
        { id: crypto.randomUUID(), text: input, sender: userName, senderId: ownSenderIdRef.current, ts: Date.now() },
      ]);
    }
    setInput("");
  };

  const displayMessages: Message[] =
    ROOM_CHAT_TRANSPORT === "mls"
      ? mlsMessages.map((m) => {
          // `isOwn` is the manager's pubkey-based verdict. The rest is a
          // fallback for rows cached before that field existed; `__self__`
          // still matters because a solo send carries no real sender id.
          const isMine =
            m.isOwn ?? (m.sourceNpub === "__self__" || m.sender_user_id === ownPubkeyHex);
          return {
            id: m.clientId ?? m.id,
            text: m.body,
            sender: isMine ? userName : hexToDisplayName.get(String(m.sender_user_id)) || "Participant",
            isMine,
          };
        })
      : messages.map((m) => ({
          ...m,
          isMine: m.senderId ? m.senderId === ownSenderIdRef.current : m.sender === userName,
        }));

  // Keeps the newest message in view once the thread is tall enough to scroll -- without
  // this, sending (or receiving) a message while scrolled to the bottom left it just past
  // the visible edge, since nothing ever moved the scroll position. Mirrors LawyerMessages.tsx's
  // identical fix for the 1:1 DM thread. Keyed on length, not the array itself: `displayMessages`
  // is a fresh array every render on the MLS transport (mlsMessages.map(...)), and depending on
  // that would re-run this on every unrelated render instead of only when a message is added.
  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [displayMessages.length]);

  return (
    <>
      {/* Thread. The panel owns the chrome, tabs and open/close state, so this
          renders only the conversation and composer. The encryption pill is shown
          only on the MLS transport, where the claim is actually true — on plain
          Yjs over WSS it would be a lie, and the room header's "Privileged &
          confidential" already carries the honest statement. */}
      {ROOM_CHAT_TRANSPORT === "mls" && (
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ alignItems: "center", px: 1.5, py: 0.75, borderBottom: "1px solid", borderColor: "divider" }}
        >
          {(() => {
            const warn = encryptionBadgeStatus === "degraded" || encryptionBadgeStatus === "unreachable";
            const openCount = [...lineStatuses.values()].filter((s) => s === "open").length;
            const label =
              encryptionBadgeStatus === "encrypted"
                ? "Encrypted"
                : encryptionBadgeStatus === "partial"
                  ? `Encrypted — ${openCount} of ${expectedLineCount} connected`
                  : encryptionBadgeStatus === "connecting"
                    ? "Connecting…"
                    : encryptionBadgeStatus === "unreachable"
                      ? "Can't reach the other participants"
                      : encryptionBadgeStatus === "degraded"
                        ? "Degraded network — messages may not send"
                        : "Unavailable";
            return (
              <>
                <LockOutlinedIcon sx={{ fontSize: 14, color: warn ? "warning.main" : "text.disabled" }} />
                <Typography variant="caption" color={warn ? "warning.main" : "text.disabled"} noWrap>
                  {label}
                </Typography>
              </>
            );
          })()}
          <Tooltip title={diagVisible ? "Hide connection details" : "Show connection details"}>
            <IconButton
              size="small"
              onClick={toggleDiag}
              aria-label="Chat connection details"
              aria-pressed={diagVisible}
              sx={{ ml: "auto", color: diagVisible ? "primary.main" : "text.disabled" }}
            >
              <NetworkCheckIcon sx={{ fontSize: 15 }} />
            </IconButton>
          </Tooltip>
        </Stack>
      )}

      <ChatDiagPanel peers={diagPeers} />

      <Box ref={threadRef} sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 1.5, py: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
        {/* Restored local history (lawyer only) renders immediately, even while
            the live MLS handshake is still in progress — only fall back to the
            full-block "connecting" placeholder when there's truly nothing local
            to show yet. Once connected, the header pill above already covers
            live status, so no separate inline indicator is needed here. */}
        {!canCompose && displayMessages.length === 0 ? (
          <Box sx={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
            {!isUnreachable && (
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", color: "text.disabled" }} aria-hidden="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className="chat-connecting-dot" style={{ animationDelay: `${i * 0.15}s` }} />
                ))}
              </Stack>
            )}
            <Typography variant="body2" color="text.disabled" sx={{ mt: 1.5, textAlign: "center", px: 2 }}>
              {isUnreachable ? "Can't reach the other participants" : (waitingLabel ?? "Connecting to chat")}
            </Typography>
          </Box>
        ) : displayMessages.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ textAlign: "center", py: 3 }}>
            No messages yet.
          </Typography>
        ) : (
          displayMessages.map((msg) => {
            const isOwn = msg.isMine;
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
          placeholder={
            isUnreachable
              ? "No one is reachable right now"
              : !canCompose
                ? (waitingLabel ?? "Connecting to chat…")
                : "Message the room..."
          }
          value={input}
          disabled={!canCompose}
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
          disabled={!canCompose || !input.trim() || !userName.trim()}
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
