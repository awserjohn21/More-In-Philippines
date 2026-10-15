/**
 * Asks before logging out, because logout deletes this device's chat history and encryption
 * keys, and end-to-end encrypted chat can't recover earlier messages here afterwards, even
 * after logging back in. Without that warning, users read the empty history as lost messages.
 */
import { CHAT_TRANSPORT } from "../../config/api";
import { showConfirm } from "../Utils/AlertContext";

/** Resolves true when it's fine to log out (nothing to lose, or the user confirmed). */
export async function confirmLogoutClearsChat(): Promise<boolean> {
  if (CHAT_TRANSPORT !== "mls") return true;
  return showConfirm(
    "Log out?",
    "Logging out removes your chat history from this device. You won't see earlier messages here again, even after you log back in. The other person keeps their copy.",
    "Log out",
    "Cancel",
  );
}
