import { showConfirm } from "../Utils/AlertContext";

/**
 * Shown while the 1:1 chat is still waiting to reach the other person. A message
 * written now is queued in this page's memory only -- MLS can't start a
 * conversation until the other person is online -- so leaving the chat discards it.
 * The old text ("will send as soon as they're online") promised more than that.
 */
export const UNSENT_WAITING_TEXT =
  "They're not online yet. Keep this chat open — your message sends when they come online. Closing or reloading discards it.";

/**
 * Asks before closing or switching away from a chat that still has an unsent message.
 * Resolves true when it's fine to leave (nothing unsent, or the user chose to).
 */
export async function confirmDiscardUnsent(hasUnsent: boolean): Promise<boolean> {
  if (!hasUnsent) return true;
  return showConfirm(
    "Leave without sending?",
    "Your message hasn't been sent yet — the other person isn't online. If you leave this chat now, it won't be sent.",
    "Leave anyway",
    "Stay",
  );
}
