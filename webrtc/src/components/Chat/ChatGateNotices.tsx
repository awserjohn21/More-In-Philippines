// What a pro bono chat shows about who may write: the status line under the header (the request
// or the upcoming booking), the client's "Only <lawyer> can send messages here" in place of the
// message box, and the lawyer's banner with Allow chat when the client's messages are silenced.
import { useState } from "react";
import { Alert, Box, Button, Typography } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import NotificationsOffOutlinedIcon from "@mui/icons-material/NotificationsOffOutlined";
import { format } from "date-fns";
import type { ChatGate } from "./chatGate";

const TONE: Record<string, "success.main" | "warning.main" | "error.main" | "text.secondary"> = {
  "Pro bono request approved": "success.main",
  "Pro bono request not approved": "error.main",
  Upcoming: "success.main",
  "Awaiting confirmation": "warning.main",
  "Reschedule requested": "warning.main",
  "Refund pending": "warning.main",
};

const BOOKING = new Set(["Upcoming", "Awaiting confirmation", "Reschedule requested", "Refund pending"]);

export function ChatGateStatus({ gate }: { gate: ChatGate | null }) {
  if (!gate?.status) return null;
  const booking = BOOKING.has(gate.status);
  const Icon = booking ? EventOutlinedIcon : InfoOutlinedIcon;
  const when =
    gate.starts_at && (gate.status === "Upcoming" || gate.status === "Awaiting confirmation")
      ? ` · ${format(new Date(gate.starts_at), "EEE, MMM d, h:mm a")}`
      : "";
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        minHeight: 36,
        px: { xs: 2, sm: 3 },
        borderBottom: "1px solid",
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Icon sx={{ fontSize: 18, color: TONE[gate.status] ?? "text.secondary" }} />
      <Typography variant="body2">
        {gate.status}
        {when}
      </Typography>
    </Box>
  );
}

/** In place of the message box while the lawyer hasn't opened chat. */
export function ClientGatedNotice({ lawyerName }: { lawyerName: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.25 }}>
      <LockOutlinedIcon sx={{ fontSize: 20, color: "text.secondary", mt: "1px" }} />
      <Typography variant="body2">
        Only {lawyerName} can send messages here for now. You'll get a notification when they write.
      </Typography>
    </Box>
  );
}

/** The lawyer's view of a silenced client, with Allow chat. Opened when they tap Allow chat. */
export function LawyerSilencedBanner({ onAllow }: { onAllow: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const allow = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onAllow();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Alert
      severity="info"
      icon={<NotificationsOffOutlinedIcon />}
      action={
        <Button color="inherit" size="small" disabled={busy} onClick={() => void allow()} sx={{ minHeight: 44 }}>
          Allow chat
        </Button>
      }
    >
      {failed
        ? "Couldn't allow chat. Check your connection and try again."
        : "This client can read your messages but can't reply. Anything they send arrives without a notification."}
    </Alert>
  );
}
