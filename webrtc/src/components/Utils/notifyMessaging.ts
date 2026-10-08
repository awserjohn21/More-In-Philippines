import api from "./apiClient";
import { CHAT_TRANSPORT } from "../../config/api";
import { sendNostrDm } from "./nostrDmSocket";
import { getNamespacedAccountInfo } from "./AuthContext";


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

/** Same mechanism as notifyLawyer — sends from the currently logged-in session
 * (here, the lawyer) to the given peer npub. Named separately for readability
 * at call sites, not because the underlying transport differs. */
export async function notifyClient(clientNpub: string, body: string): Promise<boolean> {
  return notifyLawyer(clientNpub, body);
}

/**
 * Both referral bodies name the fee explicitly. Accepting a referral transfers no money —
 * the client paid the referring lawyer and no split mechanism exists — so the DM has to say
 * that plainly, or "referral accepted" reads as though a payout followed.
 */
export function referralDmBody(): string {
  return "⚖️ A colleague has referred a matter to you. Open the Counsel tab to accept or decline. "
    + "Any fee is settled between the two of you here in chat — nothing is transferred automatically.";
}

export function referralAcceptedDmBody(): string {
  return "⚖️ Your referral was accepted. The fee is settled between the two of you here in chat — "
    + "the client's payment stays with you, so agree the split directly.";
}

export function probonoApprovedDmBody(code: string): string {
  return `Greetings! I approved your pro bono request. Your pro bono code is: ${code}\n\nEnter this pro bono code when you book a consultation with me; it covers the consultation fee.`;
}

export function refundSentDmBody(args: { amountSats: number }): string {
  return `I have sent your refund of ${args.amountSats.toLocaleString()} sats for your cancelled booking. Thank you for your patience.`;
}

export function bookingCancelledDmBody(args: {
  dateDisplay: string;
  timeDisplay: string;
  lightningAddress: string | null;
}): string {
  const address = args.lightningAddress?.trim() || 'client wallet information not provided';
  return `I have cancelled my booking for ${args.dateDisplay} ${args.timeDisplay}. I am waiting for a refund. \n\n${address}`;
}
