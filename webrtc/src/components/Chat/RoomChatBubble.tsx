// One message in the video room chat: "You" or the sender's name above it, your own in an outlined
// box at the right, everyone else's as plain text at the left, with the time and tick under the
// text. Under your own message, a line names anyone it did not reach, with Retry when it failed to
// send. If room chat messages look wrong or "Not delivered" is missing, start here.
import { Box, Link, Typography } from "@mui/material";

import MessageMeta from "./MessageMeta";
import type { RoomChatDelivery } from "../Utils/roomMlsManager";

/** "Juan", "Juan and Maria", "Juan, Maria and Ana". */
const listNames = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * The line under your own bubble while someone hasn't received it. Nothing is
 * rendered once everyone has, so a normal conversation shows no captions at
 * all. Your own message coming back is only a relay round trip, not proof that
 * each participant got it; this is built from each line's own publish result.
 */
const DeliveryCaption = ({
  delivery,
  nameFor,
  onRetry,
}: {
  delivery: RoomChatDelivery;
  nameFor: (npub: string) => string;
  onRetry?: () => void;
}) => (
  <Box aria-live="polite" sx={{ mt: 0.25, display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
    {delivery.failed.length > 0 && (
      <Typography variant="caption" color="warning.main">
        Not delivered to {listNames(delivery.failed.map(nameFor))}
        {onRetry && (
          <>
            {" · "}
            <Link component="button" variant="caption" color="inherit" onClick={onRetry} sx={{ fontWeight: 600, verticalAlign: "baseline" }}>
              Retry
            </Link>
          </>
        )}
      </Typography>
    )}
    {delivery.left.length > 0 && (
      <Typography variant="caption" color="text.disabled">
        {listNames(delivery.left.map(nameFor))} left before it was delivered
      </Typography>
    )}
  </Box>
);

/** One room chat message: its bubble, and for your own, who it has not reached. */
export default function RoomChatBubble({
  text,
  sender,
  isMine,
  time,
  status,
  delivery,
  nameFor,
  onRetry,
}: {
  text: string;
  sender: string;
  isMine: boolean;
  time: string;
  status?: "sending" | "sent";
  delivery?: RoomChatDelivery;
  nameFor: (npub: string) => string;
  onRetry?: () => void;
}) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", alignItems: isMine ? "flex-end" : "flex-start" }}>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75, mb: 0.25 }}>
        <Typography variant="caption" sx={{ fontWeight: 600, color: isMine ? "success.main" : "text.secondary" }}>
          {isMine ? "You" : sender}
        </Typography>
      </Box>
      <Box
        sx={{
          maxWidth: "85%",
          px: isMine ? 1.25 : 0,
          py: isMine ? 1 : 0,
          borderRadius: 1.5,
          ...(isMine && {
            bgcolor: "brand.surfaceRaise",
            border: "1px solid",
            borderColor: "divider",
            borderRightColor: "success.main",
            borderRightWidth: 2,
          }),
        }}
      >
        <Typography variant="body2" sx={{ color: "text.primary", overflowWrap: "anywhere", lineHeight: 1.5 }}>
          {text}
        </Typography>
        <MessageMeta time={time} status={status} />
      </Box>
      {isMine && delivery && <DeliveryCaption delivery={delivery} nameFor={nameFor} onRetry={onRetry} />}
    </Box>
  );
}
