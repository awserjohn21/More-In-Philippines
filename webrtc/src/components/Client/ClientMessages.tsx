import { useState, useEffect, useRef, useCallback } from "react";
import { format, isToday, isYesterday } from "date-fns";
import {
  Box, Typography, Stack, Avatar, Chip, Button, IconButton,
  TextField, CircularProgress, Alert, Skeleton,
  useTheme, useMediaQuery,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SendIcon from "@mui/icons-material/Send";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import api, { extractApiError } from "../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { useChat } from "../../hooks/useChat";

const CONVERSATIONS_POLL_MS = 15_000;

interface Conversation {
  conversationId: number;
  peerUserId: number;
  peerNpub: string;
  peerProfilePic: string | null;
  displayName: string;
  lastMessageAt: string | null;
  lastBody: string | null;
  lastSenderUserId: number | null;
  unread: number;
}

interface ConversationApiRow {
  conversation_id: number;
  peer_user_id: number;
  peer_npub: string;
  peer_profile_pic: string | null;
  last_message_at: string | null;
  last_message_body: string | null;
  last_message_sender_user_id: number | null;
  unread_count: number;
}

function shortNpub(npub: string): string {
  return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
}

function avatarColorKey(seed: string): "primary.main" | "success.main" | "warning.main" | "info.main" | "error.main" {
  const keys = ["primary.main", "success.main", "warning.main", "info.main", "error.main"] as const;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return keys[Math.abs(hash) % keys.length];
}

function avatarLetter(name: string, npub: string): string {
  const trimmed = name.trim();
  if (trimmed && !trimmed.startsWith("npub1")) {
    return trimmed.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  }
  return npub[5]?.toUpperCase() ?? "?";
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isToday(d)) return format(d, "h:mm a");
  if (isYesterday(d)) return "Yesterday";
  return format(d, "MMM d");
}

function mapConversation(row: ConversationApiRow): Conversation {
  return {
    conversationId: row.conversation_id,
    peerUserId: row.peer_user_id,
    peerNpub: row.peer_npub,
    peerProfilePic: row.peer_profile_pic,
    displayName: shortNpub(row.peer_npub),
    lastMessageAt: row.last_message_at,
    lastBody: row.last_message_body,
    lastSenderUserId: row.last_message_sender_user_id,
    unread: row.unread_count,
  };
}

/**
 * Client-side messaging interface. Uses same backend as LawyerMessages but for
 * client-to-lawyer conversations. Backend enforces: clients cannot message other clients,
 * only lawyers. Conversations are filtered server-side.
 */
export default function ClientMessages() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadPhase, setLoadPhase] = useState<"loading" | "error" | "empty" | "loaded">("loading");
  const [errorMsg, setErrorMsg] = useState("");

  const [selectedNpub, setSelectedNpub] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");

  const [replyText, setReplyText] = useState("");

  const threadRef = useRef<HTMLDivElement>(null);

  const activeConv = conversations.find((c) => c.peerNpub === selectedNpub) ?? null;

  const { messages, status, sendMessage, resolvedPeerId } = useChat(
    selectedNpub,
    activeConv?.peerUserId ?? null,
  );

  const resolvedNamesRef = useRef<Set<string>>(new Set());

  const loadConversations = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) setLoadPhase("loading");
    try {
      const resp = await api.get<{ conversations: ConversationApiRow[] }>("/api/chat/conversations");
      const convs = resp.data.conversations.map(mapConversation);
      setConversations((prev) => {
        const prevByNpub = new Map(prev.map((c) => [c.peerNpub, c]));
        return convs.map((c) => {
          const existing = prevByNpub.get(c.peerNpub);
          return existing && resolvedNamesRef.current.has(c.peerNpub)
            ? { ...c, displayName: existing.displayName }
            : c;
        });
      });
      setLoadPhase(convs.length === 0 ? "empty" : "loaded");
    } catch (err) {
      if (showSpinner) {
        setErrorMsg(extractApiError(err));
        setLoadPhase("error");
      }
    }
  }, []);

  useEffect(() => {
    loadConversations(true);
    const interval = setInterval(() => loadConversations(false), CONVERSATIONS_POLL_MS);
    return () => clearInterval(interval);
  }, [loadConversations]);

  useEffect(() => {
    const unresolved = conversations.filter((c) => !resolvedNamesRef.current.has(c.peerNpub));
    if (unresolved.length === 0) return;
    unresolved.forEach((c) => resolvedNamesRef.current.add(c.peerNpub));

    unresolved.forEach(async (conv) => {
      try {
        const meta = await fetchMetadata(convertToHex(conv.peerNpub) as string) as
          { display_name?: string; name?: string } | null;
        const name = meta?.display_name || meta?.name;
        if (!name) return;
        setConversations((prev) =>
          prev.map((c) => (c.peerNpub === conv.peerNpub ? { ...c, displayName: name } : c))
        );
      } catch {
        // Keep the shortNpub fallback
      }
    });
  }, [conversations]);

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [selectedNpub, messages]);

  const selectConversation = useCallback(async (conv: Conversation) => {
    setSelectedNpub(conv.peerNpub);
    setMobileView("thread");

    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.conversationId === conv.conversationId ? { ...c, unread: 0 } : c
      );
      localStorage.setItem(
        "client_unread_messages",
        updated.reduce((s, c) => s + c.unread, 0).toString()
      );
      return updated;
    });

    try {
      await api.post(`/api/chat/conversations/${conv.conversationId}/read`, {});
    } catch {
      // Non-fatal
    }
  }, []);

  const handleSend = () => {
    const text = replyText.trim();
    if (!text || status !== "open") return;
    if (sendMessage(text)) {
      setReplyText("");
    }
  };

  const renderConversationList = () => (
    <Box
      sx={{
        width: { xs: "100%", md: 320 },
        flexShrink: 0,
        borderRight: { md: "1px solid" },
        borderColor: { md: "divider" },
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.paper",
      }}
    >
      <Box sx={{ px: 2.5, py: 2, borderBottom: "1px solid", borderColor: "divider" }}>
        <Typography
          variant="caption"
          sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, color: "text.secondary" }}
        >
          Lawyer Conversations
        </Typography>
      </Box>

      <Box sx={{ flex: 1, overflowY: "auto" }}>
        {loadPhase === "loading" &&
          [0, 1, 2, 3].map((i) => (
            <Box key={i} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1.5 }}>
              <Skeleton variant="circular" width={44} height={44} />
              <Box sx={{ flex: 1 }}>
                <Skeleton variant="text" width="60%" height={18} />
                <Skeleton variant="text" width="80%" height={14} sx={{ mt: 0.5 }} />
              </Box>
            </Box>
          ))}

        {loadPhase === "error" && (
          <Box sx={{ p: 2 }}>
            <Alert
              severity="error"
              action={
                <Button size="small" color="error" onClick={() => loadConversations(true)}>
                  Retry
                </Button>
              }
            >
              {errorMsg}
            </Alert>
          </Box>
        )}

        {loadPhase === "empty" && (
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1, py: 6, px: 3 }}>
            <ForumOutlinedIcon sx={{ fontSize: 40, color: "text.disabled" }} />
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
              No messages yet. Lawyers you consult with will appear here.
            </Typography>
          </Box>
        )}

        {loadPhase === "loaded" &&
          conversations.map((conv) => {
            const isActive = selectedNpub === conv.peerNpub;
            const preview = conv.lastBody
              ? `${conv.lastSenderUserId !== null && conv.lastSenderUserId !== conv.peerUserId ? "You: " : ""}${conv.lastBody}`
              : "No messages";

            return (
              <Box
                key={conv.conversationId}
                onClick={() => selectConversation(conv)}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                  px: 2,
                  py: 1.5,
                  cursor: "pointer",
                  bgcolor: isActive ? "action.selected" : "transparent",
                  borderLeft: isActive ? "3px solid" : "3px solid transparent",
                  borderColor: isActive ? "primary.main" : "transparent",
                  transition: "background-color 180ms ease, border-color 180ms ease",
                  "&:hover": { bgcolor: isActive ? "action.selected" : "action.hover" },
                }}
              >
                <Avatar
                  src={conv.peerProfilePic ?? undefined}
                  sx={{
                    width: 44,
                    height: 44,
                    bgcolor: avatarColorKey(conv.peerNpub),
                    fontFamily: '"Cormorant Garamond", serif',
                    fontSize: "1.1rem",
                    fontWeight: 500,
                    flexShrink: 0,
                  }}
                >
                  {avatarLetter(conv.displayName, conv.peerNpub)}
                </Avatar>

                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "baseline" }}>
                    <Typography
                      variant="body2"
                      noWrap
                      sx={{ fontWeight: conv.unread > 0 ? 700 : 500, maxWidth: "70%" }}
                    >
                      {conv.displayName}
                    </Typography>
                    {conv.lastMessageAt && (
                      <Typography variant="caption" color="text.disabled" sx={{ flexShrink: 0 }}>
                        {formatTimestamp(conv.lastMessageAt)}
                      </Typography>
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ mt: 0.25 }}>
                    {preview}
                  </Typography>
                </Box>

                {conv.unread > 0 && (
                  <Chip label={conv.unread} size="small" color="primary" sx={{ flexShrink: 0 }} />
                )}
              </Box>
            );
          })}
      </Box>
    </Box>
  );

  const renderThread = () => {
    if (!activeConv) {
      return (
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", flex: 1 }}>
          <Typography color="text.secondary">Select a conversation to start messaging</Typography>
        </Box>
      );
    }

    const isLoading = status === "connecting";

    return (
      <Box sx={{ display: "flex", flexDirection: "column", flex: 1, bgcolor: "background.default" }}>
        <Box sx={{ p: 2, borderBottom: "1px solid", borderColor: "divider", bgcolor: "background.paper" }}>
          <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
            {isMobile && (
              <IconButton size="small" onClick={() => setMobileView("list")}>
                <ArrowBackIcon />
              </IconButton>
            )}
            <Typography variant="h6" sx={{ fontWeight: 600 }}>
              {activeConv.displayName}
            </Typography>
          </Stack>
        </Box>

        <Box
          ref={threadRef}
          sx={{
            flex: 1,
            overflowY: "auto",
            p: 2,
            display: "flex",
            flexDirection: "column",
            gap: 1.5,
          }}
        >
          {isLoading && <CircularProgress size={24} sx={{ alignSelf: "center", mt: 2 }} />}
          {messages.map((msg) => {
            const isMine = resolvedPeerId ? msg.sender_user_id !== resolvedPeerId : true;
            return (
              <Box
                key={msg.id}
                sx={{
                  alignSelf: isMine ? "flex-end" : "flex-start",
                  maxWidth: "75%",
                  p: 1.5,
                  borderRadius: 1.5,
                  bgcolor: isMine ? "primary.main" : "action.hover",
                  color: isMine ? "primary.contrastText" : "text.primary",
                }}
              >
                <Typography variant="body2" sx={{ wordBreak: "break-word" }}>
                  {msg.body}
                </Typography>
                <Typography variant="caption" sx={{ display: "block", mt: 0.5, opacity: 0.7 }}>
                  {formatTimestamp(msg.created_at)}
                </Typography>
              </Box>
            );
          })}
        </Box>

        <Box sx={{ p: 2, borderTop: "1px solid", borderColor: "divider", bgcolor: "background.paper" }}>
          <Stack direction="row" spacing={1}>
            <TextField
              fullWidth
              size="small"
              placeholder="Type a message..."
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              disabled={status !== "open"}
              multiline
              maxRows={4}
            />
            <IconButton
              color="primary"
              onClick={handleSend}
              disabled={status !== "open" || !replyText.trim()}
            >
              <SendIcon />
            </IconButton>
          </Stack>
          {status === "closed" && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              Connection closed. <Button size="small" onClick={() => window.location.reload()}>Reload</Button>
            </Alert>
          )}
        </Box>
      </Box>
    );
  };

  return (
    <Box sx={{ display: "flex", height: "calc(100vh - 74px)", bgcolor: "background.paper" }}>
      {!isMobile || mobileView === "list" ? renderConversationList() : renderThread()}
    </Box>
  );
}
