// Wording for the encryption badge on the 1:1 client-lawyer chat (the lock chip above the
// thread, the empty-state caption, and the booking page's "ask a question" bubble). Only the
// websocket transport lets the server read messages; mls and nostr are end-to-end, so the
// badge must not understate them, nor claim end-to-end where the platform holds the key.

import type { CHAT_TRANSPORT } from "../../config/api";

export interface ChatEncryptionLabel {
  chip: string;
  caption: string;
  phrase: string;
}

export function chatEncryptionLabel(transport: typeof CHAT_TRANSPORT): ChatEncryptionLabel {
  if (transport === "websocket") {
    return {
      chip: "ENCRYPTED AT REST",
      caption: "Messages are encrypted at rest on the server",
      phrase: "Encrypted at rest",
    };
  }
  return {
    chip: "END-TO-END ENCRYPTED",
    caption: "Messages are end-to-end encrypted",
    phrase: "End-to-end encrypted",
  };
}
