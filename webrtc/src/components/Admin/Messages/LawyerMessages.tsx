import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { nip04, nip19, getPublicKey, Relay } from "nostr-tools";
import type { Event, Filter } from "nostr-tools";
import { format, isToday, isYesterday } from "date-fns";
import {
  Box, Typography, Stack, Avatar, Chip, Button, IconButton,
  TextField, CircularProgress, Alert, Skeleton, Paper, Divider,
  AppBar, Toolbar, useTheme, useMediaQuery,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SendIcon from "@mui/icons-material/Send";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import { sendNip04DM } from "../../Utils/senddm";
import { fetchMetadata } from "../../Utils/NostrUtilsGlobal";

const RELAYS = ["wss://relay.damus.io", "wss://relay.nostr.band", "wss://nos.lol"];
const AVATAR_COLORS = ["#1e3a5f", "#0f766e", "#6d28d9", "#b45309", "#be123c", "#0369a1"];

// ─── types ──────────────────────────────────────────────────────────────────

interface DMsg {
  id: string;
  content: string;
  created_at: number;
  senderPubkey: string;
  partnerPubkey: string;
  isMe: boolean;
}

interface Conversation {
  partnerPubkey: string;
  partnerNpub: string;
  displayName: string;
  messages: DMsg[];
  unread: number;
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function shortNpub(npub: string): string {
  return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
}

function avatarColor(pubkey: string): string {
  const idx = parseInt(pubkey.slice(-2), 16) % AVATAR_COLORS.length;
  return AVATAR_COLORS[idx];
}

function avatarLetter(displayName: string, npub: string): string {
  if (displayName && displayName !== shortNpub(npub)) return displayName[0].toUpperCase();
  return npub[5]?.toUpperCase() ?? "?";
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts * 1000);
  if (isToday(d)) return format(d, "h:mm a");
  if (isYesterday(d)) return "Yesterday";
  return format(d, "MMM d");
}

function readKey(partnerPubkey: string): string {
  return `lawyer_msg_read_${partnerPubkey}`;
}

function getReadTs(partnerPubkey: string): number {
  return parseInt(localStorage.getItem(readKey(partnerPubkey)) || "0", 10);
}

function markRead(partnerPubkey: string) {
  localStorage.setItem(readKey(partnerPubkey), Math.floor(Date.now() / 1000).toString());
}

// ─── fetch all conversations ──────────────────────────────────────────────────

async function fetchAllConversations(nsec: string): Promise<Map<string, DMsg[]>> {
  const { type, data: privKey } = nip19.decode(nsec);
  if (type !== "nsec") throw new Error("Invalid nsec");
  const pk = privKey as Uint8Array;
  const lawyerPubkey = getPublicKey(pk);

  const filters: Filter[] = [
    { kinds: [4], "#p": [lawyerPubkey], limit: 300 },
    { kinds: [4], authors: [lawyerPubkey], limit: 300 },
  ];

  const allEvents: Event[] = [];
  const seen = new Set<string>();

  await Promise.all(
    RELAYS.map(async (url) => {
      try {
        const relay = await Relay.connect(url);
        const events: Event[] = [];
        const sub = relay.subscribe(filters, {
          onevent(e) { events.push(e); },
          oneose() { sub.close(); },
        });
        await new Promise((r) => setTimeout(r, 3500));
        for (const e of events) {
          if (!seen.has(e.id)) { seen.add(e.id); allEvents.push(e); }
        }
        await relay.close();
      } catch {
        // relay unavailable — skip silently
      }
    })
  );

  const byPartner = new Map<string, DMsg[]>();

  for (const event of allEvents) {
    const isMe = event.pubkey === lawyerPubkey;
    const partnerPubkey = isMe
      ? event.tags.find((t) => t[0] === "p")?.[1]
      : event.pubkey;

    if (!partnerPubkey) continue;

    try {
      const content = nip04.decrypt(pk, partnerPubkey, event.content);
      const msg: DMsg = {
        id: event.id,
        content,
        created_at: event.created_at,
        senderPubkey: event.pubkey,
        partnerPubkey,
        isMe,
      };

      if (!byPartner.has(partnerPubkey)) byPartner.set(partnerPubkey, []);
      byPartner.get(partnerPubkey)!.push(msg);
    } catch {
      // corrupted or unrelated event
    }
  }

  for (const msgs of byPartner.values()) {
    msgs.sort((a, b) => a.created_at - b.created_at);
  }

  return byPartner;
}

// ─── component ───────────────────────────────────────────────────────────────

export default function LawyerMessages() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  // Auth
  const [lawyerNsec, setLawyerNsec] = useState<string | null>(null);
  const [lawyerPubkey, setLawyerPubkey] = useState<string>("");

  // Data
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadPhase, setLoadPhase] = useState<"loading" | "error" | "empty" | "loaded">("loading");
  const [errorMsg, setErrorMsg] = useState("");

  // Selection
  const [selectedPubkey, setSelectedPubkey] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");

  // Compose
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const threadRef = useRef<HTMLDivElement>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  // ── bootstrap ───────────────────────────────────────────────────────────────

  useEffect(() => {
    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const nsec = accountInfo.nsec as string | undefined;
    if (!nsec) { setLoadPhase("error"); setErrorMsg("No Nostr private key found. Please log in again."); return; }

    try {
      const { type, data } = nip19.decode(nsec);
      if (type !== "nsec") throw new Error("bad nsec");
      setLawyerPubkey(getPublicKey(data as Uint8Array));
      setLawyerNsec(nsec);
    } catch {
      setLoadPhase("error");
      setErrorMsg("Could not decode your Nostr key. Please log in again.");
    }
  }, []);

  // ── fetch conversations ──────────────────────────────────────────────────────

  const loadConversations = useCallback(async (nsec: string) => {
    setLoadPhase("loading");
    try {
      const byPartner = await fetchAllConversations(nsec);
      if (byPartner.size === 0) { setLoadPhase("empty"); return; }

      // Build conversation objects + compute unread
      const convs: Conversation[] = Array.from(byPartner.entries()).map(([partnerPubkey, messages]) => {
        const partnerNpub = nip19.npubEncode(partnerPubkey);
        const lastMsg = messages[messages.length - 1];
        const readTs = getReadTs(partnerPubkey);
        const unread = messages.filter((m) => !m.isMe && m.created_at > readTs).length;

        return {
          partnerPubkey,
          partnerNpub,
          displayName: shortNpub(partnerNpub),
          messages,
          unread,
        };
      });

      // Sort: most recent last message first
      convs.sort((a, b) => {
        const aLast = a.messages[a.messages.length - 1]?.created_at ?? 0;
        const bLast = b.messages[b.messages.length - 1]?.created_at ?? 0;
        return bLast - aLast;
      });

      setConversations(convs);
      setLoadPhase("loaded");

      // Persist total unread for AdminMain badge
      const total = convs.reduce((sum, c) => sum + c.unread, 0);
      localStorage.setItem("lawyer_unread_messages", total.toString());

      // Resolve display names in background
      resolveDisplayNames(convs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load messages.");
      setLoadPhase("error");
    }
  }, []);

  useEffect(() => {
    if (lawyerNsec) loadConversations(lawyerNsec);
  }, [lawyerNsec, loadConversations]);

  // ── resolve display names ────────────────────────────────────────────────────

  const resolveDisplayNames = useCallback(async (convs: Conversation[]) => {
    for (const conv of convs) {
      try {
        const meta = await fetchMetadata(conv.partnerPubkey) as any;
        const name: string = meta?.display_name || meta?.name || "";
        if (name) {
          setConversations((prev) =>
            prev.map((c) =>
              c.partnerPubkey === conv.partnerPubkey ? { ...c, displayName: name } : c
            )
          );
        }
      } catch { /* name stays as short npub */ }
    }
  }, []);

  // ── real-time subscription ───────────────────────────────────────────────────

  useEffect(() => {
    if (!lawyerNsec) return;

    // Import subscribeToNip04DMs dynamically to avoid circular dep issues
    import("../../Utils/receivedm").then(({ subscribeToNip04DMs }) => {
      unsubRef.current = subscribeToNip04DMs({
        relays: RELAYS,
        userNsec: lawyerNsec,
        onMessage: (msg) => {
          const partnerPubkey = msg.sender; // for received messages, sender is the client
          const isMe = msg.sender === lawyerPubkey;

          setConversations((prev) => {
            const idx = prev.findIndex((c) => c.partnerPubkey === partnerPubkey);
            const newMsg: DMsg = {
              id: msg.id,
              content: msg.content,
              created_at: msg.created_at,
              senderPubkey: msg.sender,
              partnerPubkey,
              isMe,
            };

            if (idx === -1) {
              // new conversation
              const partnerNpub = nip19.npubEncode(partnerPubkey);
              const newConv: Conversation = {
                partnerPubkey,
                partnerNpub,
                displayName: shortNpub(partnerNpub),
                messages: [newMsg],
                unread: 1,
              };
              const updated = [newConv, ...prev];
              localStorage.setItem(
                "lawyer_unread_messages",
                updated.reduce((s, c) => s + c.unread, 0).toString()
              );
              return updated;
            }

            const conv = prev[idx];
            if (conv.messages.some((m) => m.id === msg.id)) return prev;

            const isSelected = selectedPubkey === partnerPubkey;
            const readTs = getReadTs(partnerPubkey);
            const updated = prev.map((c, i) =>
              i === idx
                ? {
                    ...c,
                    messages: [...c.messages, newMsg],
                    unread: isSelected ? 0 : c.messages.filter((m) => !m.isMe && m.created_at > readTs).length + (isMe ? 0 : 1),
                  }
                : c
            );
            // Re-sort: bubble conversation to top
            updated.sort((a, b) => {
              const aL = a.messages[a.messages.length - 1]?.created_at ?? 0;
              const bL = b.messages[b.messages.length - 1]?.created_at ?? 0;
              return bL - aL;
            });
            localStorage.setItem(
              "lawyer_unread_messages",
              updated.reduce((s, c) => s + c.unread, 0).toString()
            );
            return updated;
          });
        },
      });
    });

    return () => {
      unsubRef.current?.();
    };
  }, [lawyerNsec, lawyerPubkey, selectedPubkey]);

  // ── scroll to bottom when messages change ────────────────────────────────────

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [selectedPubkey, conversations]);

  // ── select conversation ──────────────────────────────────────────────────────

  const selectConversation = useCallback((partnerPubkey: string) => {
    setSelectedPubkey(partnerPubkey);
    setMobileView("thread");
    markRead(partnerPubkey);

    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.partnerPubkey === partnerPubkey ? { ...c, unread: 0 } : c
      );
      localStorage.setItem(
        "lawyer_unread_messages",
        updated.reduce((s, c) => s + c.unread, 0).toString()
      );
      return updated;
    });
  }, []);

  // ── send reply ───────────────────────────────────────────────────────────────

  const handleSend = async () => {
    if (!replyText.trim() || !selectedPubkey || !lawyerNsec) return;

    const selectedConv = conversations.find((c) => c.partnerPubkey === selectedPubkey);
    if (!selectedConv) return;

    const text = replyText.trim();
    setReplyText("");
    setSending(true);

    // Optimistic update
    const tempMsg: DMsg = {
      id: `temp-${Date.now()}`,
      content: text,
      created_at: Math.floor(Date.now() / 1000),
      senderPubkey: lawyerPubkey,
      partnerPubkey: selectedPubkey,
      isMe: true,
    };
    setConversations((prev) =>
      prev.map((c) =>
        c.partnerPubkey === selectedPubkey
          ? { ...c, messages: [...c.messages, tempMsg] }
          : c
      )
    );

    try {
      await sendNip04DM({
        relays: RELAYS,
        senderNsec: lawyerNsec,
        recipientNpub: selectedConv.partnerNpub,
        message: text,
      });
    } catch (err) {
      console.error("Failed to send DM:", err);
      // Remove optimistic message on failure
      setConversations((prev) =>
        prev.map((c) =>
          c.partnerPubkey === selectedPubkey
            ? { ...c, messages: c.messages.filter((m) => m.id !== tempMsg.id) }
            : c
        )
      );
    } finally {
      setSending(false);
    }
  };

  // ── derived ──────────────────────────────────────────────────────────────────

  const activeConv = conversations.find((c) => c.partnerPubkey === selectedPubkey) ?? null;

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
                <Button size="small" color="error" onClick={() => lawyerNsec && loadConversations(lawyerNsec)}>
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
            <Typography variant="body2" color="text.secondary" textAlign="center">
              No messages yet. Clients who book appointments will appear here.
            </Typography>
          </Box>
        )}

        {loadPhase === "loaded" &&
          conversations.map((conv) => {
            const lastMsg = conv.messages[conv.messages.length - 1];
            const isActive = selectedPubkey === conv.partnerPubkey;

            return (
              <Box
                key={conv.partnerPubkey}
                onClick={() => selectConversation(conv.partnerPubkey)}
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
                  sx={{
                    width: 44,
                    height: 44,
                    bgcolor: avatarColor(conv.partnerPubkey),
                    fontSize: "1rem",
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  {avatarLetter(conv.displayName, conv.partnerNpub)}
                </Avatar>

                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                    <Typography
                      variant="body2"
                      fontWeight={conv.unread > 0 ? 700 : 500}
                      noWrap
                      sx={{ maxWidth: "70%" }}
                    >
                      {conv.displayName}
                    </Typography>
                    {lastMsg && (
                      <Typography variant="caption" color="text.disabled" sx={{ flexShrink: 0 }}>
                        {formatTimestamp(lastMsg.created_at)}
                      </Typography>
                    )}
                  </Stack>

                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 0.25 }}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      noWrap
                      sx={{ maxWidth: "80%", fontWeight: conv.unread > 0 ? 600 : 400 }}
                    >
                      {lastMsg
                        ? `${lastMsg.isMe ? "You: " : ""}${lastMsg.content}`
                        : "No messages"}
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
            All messages are end-to-end encrypted via NIP-04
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
              onClick={() => { setMobileView("list"); setSelectedPubkey(null); }}
              sx={{ mr: 0.5 }}
            >
              <ArrowBackIcon />
            </IconButton>
          )}
          <Avatar
            sx={{
              width: 36,
              height: 36,
              bgcolor: avatarColor(activeConv.partnerPubkey),
              fontSize: "0.875rem",
              fontWeight: 700,
            }}
          >
            {avatarLetter(activeConv.displayName, activeConv.partnerNpub)}
          </Avatar>
          <Box>
            <Typography variant="body2" fontWeight={700}>
              {activeConv.displayName}
            </Typography>
            <Typography
              variant="caption"
              color="text.disabled"
              sx={{ fontFamily: "monospace", fontSize: "0.7rem" }}
            >
              {shortNpub(activeConv.partnerNpub)}
            </Typography>
          </Box>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ ml: "auto" }}>
            <LockOutlinedIcon sx={{ fontSize: 14, color: "text.disabled" }} />
            <Typography variant="caption" color="text.disabled">
              NIP-04 encrypted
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
          {activeConv.messages.map((msg, i) => {
            const prevMsg = activeConv.messages[i - 1];
            const showDate =
              !prevMsg ||
              format(new Date(prevMsg.created_at * 1000), "yyyy-MM-dd") !==
                format(new Date(msg.created_at * 1000), "yyyy-MM-dd");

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
                      {isToday(new Date(msg.created_at * 1000))
                        ? "Today"
                        : isYesterday(new Date(msg.created_at * 1000))
                        ? "Yesterday"
                        : format(new Date(msg.created_at * 1000), "MMMM d, yyyy")}
                    </Typography>
                  </Box>
                )}

                <Box
                  sx={{
                    display: "flex",
                    justifyContent: msg.isMe ? "flex-end" : "flex-start",
                  }}
                >
                  <Box
                    sx={{
                      maxWidth: "72%",
                      px: 2,
                      py: 1.25,
                      borderRadius: msg.isMe ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
                      bgcolor: msg.isMe ? "primary.main" : "background.paper",
                      color: msg.isMe ? "primary.contrastText" : "text.primary",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
                      wordBreak: "break-word",
                    }}
                  >
                    <Typography variant="body2">{msg.content}</Typography>
                    <Typography
                      variant="caption"
                      sx={{
                        display: "block",
                        mt: 0.5,
                        textAlign: "right",
                        color: msg.isMe ? "rgba(255,255,255,0.65)" : "text.disabled",
                        fontSize: "0.68rem",
                      }}
                    >
                      {format(new Date(msg.created_at * 1000), "h:mm a")}
                    </Typography>
                  </Box>
                </Box>
              </Box>
            );
          })}
        </Box>

        {/* Compose */}
        <Box
          sx={{
            px: { xs: 1.5, sm: 2.5 },
            py: 1.5,
            borderTop: "1px solid",
            borderColor: "divider",
            bgcolor: "background.paper",
            display: "flex",
            alignItems: "flex-end",
            gap: 1,
          }}
        >
          <TextField
            multiline
            maxRows={4}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Reply to client…"
            variant="outlined"
            size="small"
            fullWidth
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            sx={{
              "& .MuiOutlinedInput-root": { borderRadius: 2, bgcolor: "grey.50" },
            }}
          />
          <IconButton
            color="primary"
            onClick={handleSend}
            disabled={!replyText.trim() || sending}
            sx={{ mb: 0.25 }}
          >
            {sending ? <CircularProgress size={20} /> : <SendIcon />}
          </IconButton>
        </Box>
      </Box>
    );
  };

  // ─── main layout ─────────────────────────────────────────────────────────────

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "grey.50", display: "flex", flexDirection: "column" }}>
      {/* AppBar */}
      <AppBar position="sticky" color="default" elevation={1}>
        <Toolbar>
          <IconButton edge="start" onClick={() => navigate("/admin/dashboard")} sx={{ mr: 1.5 }}>
            <ArrowBackIcon />
          </IconButton>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ flexGrow: 1 }}>
            <Typography variant="h6" fontWeight={700}>
              Client Messages
            </Typography>
            <LockOutlinedIcon sx={{ fontSize: 16, color: "text.disabled" }} />
          </Stack>
        </Toolbar>
      </AppBar>

      {/* Two-column body */}
      <Box sx={{ flex: 1, display: "flex", overflow: "hidden", maxHeight: "calc(100vh - 64px)" }}>
        {/* Left: conversation list — hidden on mobile when thread is open */}
        {(!isMobile || mobileView === "list") && renderConversationList()}

        {/* Right: thread view — hidden on mobile when list is shown */}
        {(!isMobile || mobileView === "thread") && renderThread()}
      </Box>
    </Box>
  );
}
