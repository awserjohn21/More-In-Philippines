// The lawyer's "My clients" list on Chat, the client card that opens from it, and the Lawyer or
// Client tag on each conversation. This runs when the lawyer opens Chat and picks a client to
// message. When it fails they report a booked client missing from My clients, Start chat doing
// nothing or showing an error, or "Open client file" landing on the wrong client.
import { format } from "date-fns";
import { Link as RouterLink } from "react-router-dom";
import {
  Alert, alpha, Avatar, Box, Button, ButtonBase, Chip, CircularProgress, IconButton, Stack, Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { chatEncryptionLabel } from "../../Utils/chatEncryptionLabel";
import { CHAT_TRANSPORT } from "../../../config/api";
import type { BookedClient } from "./bookedClients";

export type NamedClient = BookedClient & { name: string };

const sessionLine = (c: BookedClient) =>
  c.nextSession
    ? `Next session ${format(new Date(c.nextSession), "MMM d")}`
    : c.lastSession
      ? `Last session ${format(new Date(c.lastSession), "MMM d")}`
      : "";

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

function ClientAvatar({ name, size }: { name: string; size: number }) {
  return (
    <Avatar
      sx={{
        width: size, height: size, flexShrink: 0, fontWeight: 600, fontSize: size * 0.4,
        bgcolor: (t) => alpha(t.palette.primary.main, 0.14), color: "primary.main",
      }}
    >
      {initial(name)}
    </Avatar>
  );
}

/** Outlined, so it reads as a label and not as the unread count beside it. */
export function PeerKindTag({ isLawyer }: { isLawyer: boolean }) {
  return (
    <Chip
      label={isLawyer ? "Lawyer" : "Client"}
      size="small"
      variant="outlined"
      color={isLawyer ? "default" : "primary"}
      sx={{ height: 18, fontSize: "0.68rem", fontWeight: 600, flexShrink: 0, "& .MuiChip-label": { px: 0.75 } }}
    />
  );
}

export function MyClientsSection({ clients, selectedNpub, onSelect }: {
  clients: NamedClient[];
  selectedNpub: string | null;
  onSelect: (npub: string) => void;
}) {
  return (
    <Box component="section" aria-labelledby="my-clients-heading" sx={{ mt: 1.5, pt: 1.5, borderTop: "1px solid", borderColor: "divider" }}>
      <Stack direction="row" sx={{ px: 2.5, pb: 0.75, alignItems: "baseline", justifyContent: "space-between" }}>
        <Typography
          id="my-clients-heading"
          component="h2"
          variant="caption"
          sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, color: "text.secondary" }}
        >
          My clients
        </Typography>
        <Typography variant="caption" color="text.secondary">No chat yet · {clients.length}</Typography>
      </Stack>
      {clients.map((c) => {
        const selected = c.npub === selectedNpub;
        return (
          <ButtonBase
            key={c.npub}
            focusRipple
            aria-pressed={selected}
            onClick={() => onSelect(c.npub)}
            sx={{
              display: "flex", width: "calc(100% - 16px)", mx: 1, px: 1.5, py: 1.25, gap: 1.5,
              justifyContent: "flex-start", textAlign: "left", borderRadius: "10px", minHeight: 56,
              bgcolor: selected ? "action.selected" : "transparent",
              "&:hover, &.Mui-focusVisible": { bgcolor: selected ? "action.selected" : "action.hover" },
            }}
          >
            <ClientAvatar name={c.name} size={40} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>{c.name}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                {sessionLine(c)}
              </Typography>
            </Box>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0, p: 1.5, borderRadius: 2, border: "1px solid", borderColor: "divider", bgcolor: "background.default" }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.5 }}>{value}</Typography>
    </Box>
  );
}

/**
 * Shown instead of a thread when the lawyer picks someone under My clients, so a chat only
 * begins when they press Start chat.
 */
export function ClientStartCard({ client, starting, error, onStart, onBack }: {
  client: NamedClient;
  starting: boolean;
  error: string | null;
  onStart: () => void;
  /** Phone only: back to the list. */
  onBack?: () => void;
}) {
  return (
    <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", bgcolor: "background.default", overflowY: "auto" }}>
      {onBack && (
        <Box sx={{ px: 0.5, py: 0.5, borderBottom: "1px solid", borderColor: "divider", bgcolor: "background.paper" }}>
          <IconButton onClick={onBack} aria-label="Back to conversations" sx={{ width: 44, height: 44 }}>
            <ArrowBackIcon />
          </IconButton>
        </Box>
      )}
      <Box sx={{ flex: 1, display: "flex", alignItems: { xs: "stretch", sm: "center" }, justifyContent: "center", p: { xs: 2, sm: 4 } }}>
        <Box
          component="section"
          aria-label={client.name}
          sx={{
            width: "100%", maxWidth: 560, display: "flex", flexDirection: "column", gap: 2.25,
            p: { xs: 2.5, sm: 3.5 }, borderRadius: 3, border: "1px solid", borderColor: "divider", bgcolor: "background.paper",
          }}
        >
          <Stack direction="row" sx={{ gap: 2, alignItems: "center" }}>
            <ClientAvatar name={client.name} size={64} />
            <Stack direction="row" sx={{ gap: 1, alignItems: "center", minWidth: 0 }}>
              <Typography variant="h6" component="h2" noWrap sx={{ fontWeight: 600 }}>{client.name}</Typography>
              <PeerKindTag isLawyer={false} />
            </Stack>
          </Stack>
          <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1.5 }}>
            <Stat label="Next session" value={client.nextSession ? format(new Date(client.nextSession), "MMM d · h:mm a") : "None booked"} />
            <Stat label="Last session" value={client.lastSession ? format(new Date(client.lastSession), "MMM d") : "Not yet"} />
            <Stat label="Confirmed sessions" value={String(client.confirmedSessions)} />
          </Stack>
          <Typography variant="body2" color="text.secondary">No messages with this client yet.</Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction={{ xs: "column-reverse", sm: "row" }} sx={{ gap: 1, alignItems: { xs: "stretch", sm: "center" } }}>
            <Stack direction="row" sx={{ gap: 0.75, alignItems: "center", flex: 1, justifyContent: { xs: "center", sm: "flex-start" } }}>
              <LockOutlinedIcon sx={{ fontSize: 14, color: "text.secondary" }} />
              <Typography variant="caption" color="text.secondary">{chatEncryptionLabel(CHAT_TRANSPORT).caption}</Typography>
            </Stack>
            {client.matterId != null && (
              <Button
                component={RouterLink}
                to={`/admin/clients?matter=${client.matterId}`}
                sx={{ textTransform: "none", minHeight: 44 }}
              >
                Open client file
              </Button>
            )}
            <Button
              variant="contained"
              onClick={onStart}
              disabled={starting}
              startIcon={starting ? <CircularProgress size={16} color="inherit" /> : undefined}
              sx={{ textTransform: "none", fontWeight: 600, minHeight: 44 }}
            >
              Start chat
            </Button>
          </Stack>
        </Box>
      </Box>
    </Box>
  );
}
