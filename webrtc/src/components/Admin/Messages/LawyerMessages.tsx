import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { format, isToday, isYesterday } from "date-fns";
import {
  Box, Typography, Stack, Avatar, Chip, Button, IconButton,
  TextField, CircularProgress, Alert, Skeleton,
  AppBar, Toolbar, useTheme, useMediaQuery,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SendIcon from "@mui/icons-material/Send";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import api, { extractApiError } from "../../Utils/apiClient";
import { useChat } from "../../../hooks/useChat";
import type { ChatAttachment } from "../../Utils/chatSocket";
import { AttachmentPicker, type AttachmentPickerHandle } from "../../Chat/AttachmentPicker";
import { AttachmentBubble } from "../../Chat/AttachmentBubble";

const AVATAR_COLORS = ["#1e3a5f", "#0f766e", "#6d28d9", "#b45309", "#be123c", "#0369a1"];
/** Background poll cadence so unread counts / new conversations stay fresh. */
const CONVERSATIONS_POLL_MS = 15_000;

// ─── types ──────────────────────────────────────────────────────────────────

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

// ─── helpers ─────────────────────────────────────────────────────────────────

function shortNpub(npub: string): string {
  return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
}

function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function avatarLetter(npub: string): string {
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

// ─── component ───────────────────────────────────────────────────────────────

export default function LawyerMessages() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadPhase, setLoadPhase] = useState<"loading" | "error" | "empty" | "loaded">("loading");
  const [errorMsg, setErrorMsg] = useState("");

  const [selectedNpub, setSelectedNpub] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");

  const [replyText, setReplyText] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const attachmentPickerRef = useRef<AttachmentPickerHandle>(null);

  const threadRef = useRef<HTMLDivElement>(null);

  const activeConv = conversations.find((c) => c.peerNpub === selectedNpub) ?? null;

  // Live thread for the selected conversation (history + realtime over WebSocket).
  const { messages, status, sendMessage, retryMessage, resolvedPeerId, prepareAttachment, decryptAttachment } = useChat(
    selectedNpub,
    activeConv?.peerUserId ?? null,
  );

  // ── fetch conversations ────────────────────────────────────────────────────

  const loadConversations = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) setLoadPhase("loading");
    try {
      const resp = await api.get<{ conversations: ConversationApiRow[] }>("/api/chat/conversations");
      const convs = resp.data.conversations.map(mapConversation);
      setConversations(convs);
      setLoadPhase(convs.length === 0 ? "empty" : "loaded");

      const totalUnread = convs.reduce((sum, c) => sum + c.unread, 0);
      localStorage.setItem("lawyer_unread_messages", totalUnread.toString());
    } catch (err) {
      // Background polls should not blow away a working view.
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

  // ── scroll to bottom on new messages ──────────────────────────────────────

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [selectedNpub, messages]);

  // Switching conversations must not carry attachments encrypted against the previous peer's
  // MLS group over to this one.
  useEffect(() => {
    attachmentPickerRef.current?.clear();
    setPendingAttachments([]);
  }, [selectedNpub]);

  // ── select conversation ────────────────────────────────────────────────────

  const selectConversation = useCallback(async (conv: Conversation) => {
    setSelectedNpub(conv.peerNpub);
    setMobileView("thread");

    // Clear unread locally and persist on the server.
    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.conversationId === conv.conversationId ? { ...c, unread: 0 } : c
      );
      localStorage.setItem(
        "lawyer_unread_messages",
        updated.reduce((s, c) => s + c.unread, 0).toString()
      );
      return updated;
    });

    try {
      await api.post(`/api/chat/conversations/${conv.conversationId}/read`, {});
    } catch {
      // Non-fatal: unread will reconcile on the next poll.
    }
  }, []);

  // ── send reply ──────────────────────────────────────────────────────────────

  const handleSend = () => {
    const text = replyText.trim();
    if ((!text && pendingAttachments.length === 0) || status !== "open") return;
    if (attachmentPickerRef.current?.hasPending()) return;
    if (sendMessage(text, pendingAttachments.length > 0 ? pendingAttachments : undefined)) {
      setReplyText("");
      setPendingAttachments([]);
      attachmentPickerRef.current?.clear();
    }
  };

  // ── renders ──────────────────────────────────────────────────────────────────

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
          Client Conversations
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
              No messages yet. Clients who book appointments will appear here.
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
                  bgcolor: isActive ? "primary.50" : "transparent",
                  borderLeft: isActive ? "3px solid" : "3px solid transparent",
                  borderColor: isActive ? "primary.main" : "transparent",
                  transition: "background-color 180ms ease, border-color 180ms ease",
                  "&:hover": { bgcolor: isActive ? "primary.50" : "grey.50" },
                }}
              >
                <Avatar
                  src={conv.peerProfilePic ?? undefined}
                  sx={{
                    width: 44,
                    height: 44,
                    bgcolor: avatarColor(conv.peerNpub),
                    fontSize: "1rem",
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  {avatarLetter(conv.peerNpub)}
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

                  <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mt: 0.25 }}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      noWrap
                      sx={{ maxWidth: "80%", fontWeight: conv.unread > 0 ? 600 : 400 }}
                    >
                      {preview}
                    </Typography>
                    {conv.unread > 0 && (
                      <Chip
                        label={conv.unread}
                        size="small"
                        color="primary"
                        sx={{ height: 18, fontSize: "0.7rem", ml: 0.5 }}
                      />
                    )}
                  </Stack>
                </Box>
              </Box>
            );
          })}
      </Box>
    </Box>
  );

  const renderThread = () => {
    if (!activeConv) {
      return (
        <Box
          sx={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 1.5,
            bgcolor: "grey.50",
          }}
        >
          <LockOutlinedIcon sx={{ fontSize: 48, color: "text.disabled" }} />
          <Typography variant="body2" color="text.secondary">
            Select a conversation to read messages
          </Typography>
          <Typography variant="caption" color="text.disabled">
            Messages are encrypted at rest on the MIL - Offline backend
          </Typography>
        </Box>
      );
    }

    return (
      <Box sx={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {/* Thread header */}
        <Box
          sx={{
            px: 2.5,
            py: 1.5,
            borderBottom: "1px solid",
            borderColor: "divider",
            bgcolor: "background.paper",
            display: "flex",
            alignItems: "center",
            gap: 1.5,
          }}
        >
          {isMobile && (
            <IconButton
              size="small"
              onClick={() => { setMobileView("list"); setSelectedNpub(null); }}
              sx={{ mr: 0.5 }}
            >
              <ArrowBackIcon />
            </IconButton>
          )}
          <Avatar
            src={activeConv.peerProfilePic ?? undefined}
            sx={{
              width: 36,
              height: 36,
              bgcolor: avatarColor(activeConv.peerNpub),
              fontSize: "0.875rem",
              fontWeight: 700,
            }}
          >
            {avatarLetter(activeConv.peerNpub)}
          </Avatar>
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {activeConv.displayName}
            </Typography>
            <Typography
              variant="caption"
              color="text.disabled"
              sx={{ fontFamily: "monospace", fontSize: "0.7rem" }}
            >
              {shortNpub(activeConv.peerNpub)}
            </Typography>
          </Box>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", ml: "auto" }}>
            <LockOutlinedIcon sx={{ fontSize: 14, color: "text.disabled" }} />
            <Typography variant="caption" color="text.disabled">
              {status === "open"
                ? "Encrypted"
                : status === "connecting"
                  ? "Connecting…"
                  : status === "unavailable"
                    ? "Unavailable"
                    : "Reconnecting…"}
            </Typography>
          </Stack>
        </Box>

        {/* Messages */}
        <Box
          ref={threadRef}
          sx={{
            flex: 1,
            overflowY: "auto",
            px: { xs: 2, sm: 3 },
            py: 2,
            display: "flex",
            flexDirection: "column",
            gap: 1,
            bgcolor: "grey.50",
          }}
        >
          {messages.map((msg, i) => {
            const isMe = resolvedPeerId !== null ? msg.sender_user_id !== resolvedPeerId : true;
            const date = new Date(msg.created_at);
            const prevMsg = messages[i - 1];
            const showDate =
              !prevMsg ||
              format(new Date(prevMsg.created_at), "yyyy-MM-dd") !== format(date, "yyyy-MM-dd");

            return (
              <Box key={msg.id}>
                {showDate && (
                  <Box sx={{ display: "flex", justifyContent: "center", my: 1.5 }}>
                    <Typography
                      variant="caption"
                      sx={{
                        bgcolor: "background.paper",
                        border: "1px solid",
                        borderColor: "divider",
                        px: 1.5,
                        py: 0.25,
                        borderRadius: 10,
                        color: "text.secondary",
                      }}
                    >
                      {isToday(date) ? "Today" : isYesterday(date) ? "Yesterday" : format(date, "MMMM d, yyyy")}
                    </Typography>
                  </Box>
                )}

                <Box sx={{ display: "flex", justifyContent: isMe ? "flex-end" : "flex-start" }}>
                  <Box
                    sx={{
                      maxWidth: "72%",
                      px: 2,
                      py: 1.25,
                      borderRadius: isMe ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
                      bgcolor: isMe ? "primary.main" : "background.paper",
                      color: isMe ? "primary.contrastText" : "text.primary",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
                      wordBreak: "break-word",
                    }}
                  >
                    {msg.attachments && msg.attachments.length > 0 && (
                      <Stack spacing={0.75} sx={{ mb: msg.body ? 0.75 : 0 }}>
                        {msg.attachments.map((att) => (
                          <AttachmentBubble key={att.imetaTagJson} attachment={att} decryptAttachment={decryptAttachment} />
                        ))}
                      </Stack>
                    )}
                    {msg.body && <Typography variant="body2">{msg.body}</Typography>}
                    <Typography
                      variant="caption"
                      sx={{
                        display: "block",
                        mt: 0.5,
                        textAlign: "right",
                        color: isMe ? "rgba(255,255,255,0.65)" : "text.disabled",
                        fontSize: "0.68rem",
                      }}
                    >
                      {format(date, "h:mm a")}
                    </Typography>
                    {msg.status === "sending" && (
                      <Typography
                        variant="caption"
                        sx={{
                          display: "block",
                          mt: 0.25,
                          textAlign: "right",
                          fontStyle: "italic",
                          color: isMe ? "rgba(255,255,255,0.65)" : "text.disabled",
                          fontSize: "0.68rem",
                        }}
                      >
                        Sending…
                      </Typography>
                    )}
                    {msg.status === "failed" && (
                      <Typography
                        variant="caption"
                        onClick={() => msg.clientId && retryMessage(msg.clientId)}
                        sx={{
                          display: "block",
                          mt: 0.25,
                          textAlign: "right",
                          fontSize: "0.68rem",
                          color: "error.main",
                          cursor: "pointer",
                          textDecoration: "underline",
                        }}
                      >
                        Failed — tap to retry
                      </Typography>
                    )}
                  </Box>
                </Box>
              </Box>
            );
          })}
        </Box>

        {/* Compose */}
        {status === "unavailable" && (
          <Alert severity="info" sx={{ mx: { xs: 1.5, sm: 2.5 }, mt: 1.5 }}>
            Encrypted chat isn't available here yet. It needs signing in with your private key
            directly (extension / NIP-07 sign-in isn't supported), and — for the MLS transport —
            a browser with WebAssembly support.
          </Alert>
        )}
        <Box
          sx={{
            px: { xs: 1.5, sm: 2.5 },
            py: 1.5,
            borderTop: "1px solid",
            borderColor: "divider",
            bgcolor: "background.paper",
          }}
        >
          <Stack direction="row" sx={{ alignItems: "flex-end", gap: 1 }}>
            <AttachmentPicker
              ref={attachmentPickerRef}
              peerNpub={selectedNpub ?? ""}
              disabled={status !== "open"}
              prepareAttachment={prepareAttachment}
              onAttachmentsChange={setPendingAttachments}
            />
            <TextField
              multiline
              maxRows={4}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Reply to client…"
              variant="outlined"
              size="small"
              fullWidth
              disabled={status === "unavailable"}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              sx={{ "& .MuiOutlinedInput-root": { borderRadius: 2, bgcolor: "grey.50" } }}
            />
            <IconButton
              color="primary"
              onClick={handleSend}
              disabled={
                (!replyText.trim() && pendingAttachments.length === 0) ||
                status !== "open" ||
                (attachmentPickerRef.current?.hasPending() ?? false)
              }
              sx={{ mb: 0.25 }}
            >
              {status === "connecting" ? <CircularProgress size={20} /> : <SendIcon />}
            </IconButton>
          </Stack>
        </Box>
      </Box>
    );
  };

  // ─── main layout ─────────────────────────────────────────────────────────────

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "grey.50", display: "flex", flexDirection: "column" }}>
      <AppBar position="sticky" color="default" elevation={1}>
        <Toolbar>
          <IconButton edge="start" onClick={() => navigate("/admin/dashboard")} sx={{ mr: 1.5 }}>
            <ArrowBackIcon />
          </IconButton>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexGrow: 1 }}>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Client Messages
            </Typography>
            <LockOutlinedIcon sx={{ fontSize: 16, color: "text.disabled" }} />
          </Stack>
        </Toolbar>
      </AppBar>

      <Box sx={{ flex: 1, display: "flex", overflow: "hidden", maxHeight: "calc(100vh - 64px)" }}>
        {(!isMobile || mobileView === "list") && renderConversationList()}
        {(!isMobile || mobileView === "thread") && renderThread()}
      </Box>
    </Box>
  );
}
