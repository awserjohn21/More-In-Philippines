// The time and delivery mark at the foot of each message in the client and lawyer Messages
// pages: a clock while sending, one tick once sent, two ticks once delivered, and a red Retry
// when a message could not be sent. If the ticks look wrong or Retry does nothing, start here.
import { Box, Link, Typography } from "@mui/material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import DoneIcon from "@mui/icons-material/Done";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";
import type { ChatMessage } from "../Utils/chatSocket";

// text.secondary rather than the time's text.disabled: on a tinted bubble the fainter one drops
// under the 3:1 an icon needs to be made out.
const ICON_SX = { fontSize: 14, color: "text.secondary" };

/**
 * Time and delivery status on one line. Two ticks mean the other phone received the message,
 * not that it was read, so they stay the same colour as one tick.
 */
export default function MessageMeta({
  time,
  status,
  onRetry,
  color,
}: {
  time: string;
  status?: ChatMessage["status"];
  onRetry?: () => void;
  /** The bubble's own ink, for a solid bubble where the theme's greys would not read. */
  color?: string;
}) {
  const iconSx = color ? { ...ICON_SX, color } : ICON_SX;
  return (
    <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 0.5, mt: 0.5 }}>
      <Typography variant="caption" sx={{ color: color ?? "text.disabled", fontSize: "0.68rem", lineHeight: 1.4 }}>
        {time}
      </Typography>
      {status === "sending" && <AccessTimeIcon titleAccess="Sending" sx={iconSx} />}
      {status === "sent" && <DoneIcon titleAccess="Sent" sx={iconSx} />}
      {status === "delivered" && <DoneAllIcon titleAccess="Delivered" sx={iconSx} />}
      {status === "failed" && (
        <Link
          component="button"
          type="button"
          onClick={onRetry}
          aria-label="Not sent. Retry"
          underline="always"
          sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, color: "error.main", fontSize: "0.68rem", fontWeight: 600 }}
        >
          <ErrorOutlineIcon sx={{ fontSize: 14 }} />
          Retry
        </Link>
      )}
    </Box>
  );
}
