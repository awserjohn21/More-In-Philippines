import api from "../../Utils/apiClient";
import { CHAT_TRANSPORT } from "../../../config/api";
import { sendNostrDm } from "../../Utils/nostrDmSocket";
import { getNamespacedAccountInfo } from "../../Utils/AuthContext";


/**
 * Sends a booking/payment notification to the lawyer over whichever chat
 * transport is active. Under the Nostr transport, the client already has
 * its own nsec in scope right here (right after a successful payment), so
 * this publishes directly instead of going through the backend's
 * `/api/chat/send` (which requires the caller's own auth and has no Nostr
 * key material to sign on anyone's behalf). Returns `false` for a NIP-07
 * signer, since NIP-17 sends aren't supported for that signer type (T5).
 */
export async function notifyLawyer(lawyerNpub: string, body: string): Promise<boolean> {
  if (CHAT_TRANSPORT === "nostr") {
    if (getNamespacedAccountInfo().signerType === "nip-07") {
      return false;
    }
    return sendNostrDm(lawyerNpub, body);
  }
  await api.post("/api/chat/send", { peer_npub: lawyerNpub, body });
  return true;
}

export function bookingDmBody(args: { timeSlotDisplay: string; selectedDateISO: string | null }): string {
  const when = args.selectedDateISO
    ? `${new Date(args.selectedDateISO).toLocaleDateString()} — ${args.timeSlotDisplay}`
    : args.timeSlotDisplay;
  return `📅 A client has booked and paid for a video consultation: ${when}.`;
}

export function onchainHireDmBody(args: { amountSats?: number; txid?: string | null }): string {
  const amount = args.amountSats != null ? ` (${args.amountSats} sats)` : "";
  const tx = args.txid ? `\nTxID: ${args.txid}` : "";
  return `⚖️ A client has hired you and completed an on-chain payment${amount}.${tx}`;
}