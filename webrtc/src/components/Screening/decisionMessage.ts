// Tells the client in their chat with the lawyer that a pro bono request was approved or not,
// with a link that books with the approved code already applied. Runs right after the lawyer
// approves or denies in Eligibility Review. If a client was never told, look here.
import { CHAT_TRANSPORT } from "../../config/api";
import { requestAppDecisionMessage, type AppDecisionMessage } from "../Auth/milBridge";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { MlsChatSocket } from "../Utils/mlsChatSocket";

export type DecisionMessage = AppDecisionMessage;

export const DECISION_SEND_TIMEOUT_MS = 45_000;

/**
 * Wire contract with MoreInLaw - Offline: its Messages page turns a last line of exactly
 * `<portal>/app/book/<id>?probono=1` into a Book consultation button, and builds the same text
 * itself when the lawyer approves from inside the app.
 */
export function decisionMessageText(message: DecisionMessage, origin: string): string {
  if (message.status === "approved") {
    return `Your pro bono request was approved. Book your free consultation:\n${origin}/app/book/${message.lawyerId}?probono=1`;
  }
  const reason = message.notes?.trim();
  return reason
    ? `Your pro bono request was not approved.\nReason: ${reason}`
    : "Your pro bono request was not approved.";
}

/** True once a relay accepted the message; false on any failure or after the timeout. */
export function sendDecisionMessage(
  message: DecisionMessage,
  timeoutMs: number = DECISION_SEND_TIMEOUT_MS,
): Promise<boolean> {
  if (getNamespacedAccountInfo().signerType === "vd-bridge") {
    return requestAppDecisionMessage(message, timeoutMs) ?? Promise.resolve(false);
  }
  // shortcut: MLS only, the transport every deploy uses; add /api/chat/send if websocket returns.
  if (CHAT_TRANSPORT !== "mls") return Promise.resolve(false);
  return sendOverMls(message.clientNpub, decisionMessageText(message, window.location.origin), timeoutMs);
}

const FATAL_SETUP_ERROR = /^(INVALID_PEER_NPUB|INVALID_NSEC|MLS_SETUP_FAILED|SIGNER_)/;

function sendOverMls(clientNpub: string, text: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: MlsChatSocket | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.close();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    // Only setup failures end it early: MLS_HANDSHAKE_TIMEOUT and inbox errors are reported while
    // the socket keeps retrying, and a send can still land after them.
    socket = new MlsChatSocket(clientNpub, {
      onError: (code) => {
        if (FATAL_SETUP_ERROR.test(code)) finish(false);
      },
    });
    // The constructor reports a bad npub synchronously, before `socket` was assigned to close.
    if (settled) {
      socket.close();
      return;
    }
    if (!socket.send(text, undefined, { onPublished: finish })) finish(false);
  });
}
