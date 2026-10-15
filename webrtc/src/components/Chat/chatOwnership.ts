// Whether this browser tab runs chat. Only one tab per account may, because two tabs would each
// advance the chat keys on their own: messages sent from one get rejected and each overwrites
// the other's saved keys. The other tabs show "Chat is open in another tab". If chat stays on
// "Chat is open in another tab" or nothing connects in a tab, this is the state to check.
import { create } from "zustand";

/**
 * `off`: no lock started (logged out, or not an MLS chat account), so nothing is restricted.
 * `acquiring`: asking the browser for the lock. `owner`: this tab runs chat. `elsewhere`:
 * another tab does. `taking-over`: this tab asked for chat and is waiting for the other tab.
 */
export type ChatOwnership = "off" | "acquiring" | "owner" | "elsewhere" | "taking-over";

export const useChatOwnership = create<{ status: ChatOwnership }>(() => ({ status: "off" }));

/** Read at the moment of use, not from a render: the lock can move between a render and its effect. */
export function chatMayRunHere(): boolean {
  const { status } = useChatOwnership.getState();
  return status === "owner" || status === "off";
}

/** Thrown by the chat engine in a tab that doesn't own chat. */
export class ChatElsewhereError extends Error {
  readonly code = "CHAT_ELSEWHERE";

  constructor() {
    super("Chat is open in another tab");
    this.name = "ChatElsewhereError";
  }
}
