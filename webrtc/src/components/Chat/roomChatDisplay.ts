// The time and tick on each message in the video room chat. A clock while your message is still
// going out, one tick once every participant was sent it, and no tick at all when it failed for
// someone, someone left first, or you were alone in the room. Room chat has no read or delivery
// receipts, so there is never a second tick. If a room message shows the wrong tick or time, start here.
import { format } from "date-fns";

import type { ChatMessage } from "../Utils/chatSocket";
import type { RoomChatDelivery } from "../Utils/roomMlsManager";

/**
 * The tick for one room message, or `undefined` for none. "sent" means the message went out on
 * every participant's line, not that their app received it: room lines carry no receipts.
 */
export function roomMessageStatus({
  isMine,
  status,
  delivery,
  localOnly,
}: {
  isMine: boolean;
  status?: ChatMessage["status"];
  delivery?: RoomChatDelivery;
  /** Sent while alone in the room, so nobody was sent it. */
  localOnly?: boolean;
}): "sending" | "sent" | undefined {
  if (!isMine || localOnly) return undefined;
  if (status === "sending" || (delivery?.pending.length ?? 0) > 0) return "sending";
  if ((delivery?.failed.length ?? 0) > 0 || (delivery?.left.length ?? 0) > 0) return undefined;
  return "sent";
}

/** "2:14 PM", or "" when the message carried no usable time. */
export function formatRoomTime(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  return format(new Date(ms), "h:mm a");
}
