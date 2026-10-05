import { parseImetaTag, type ChatAttachment, type ChatMessage } from "./chatSocket";

/**
 * Tag naming the original event id a resent message is a redelivery of (see
 * `MlsChatSocket.resendUndelivered`). A resend is necessarily a *new* Nostr event
 * with a new id, but it is not a new message — {@link mlsToChatMessage} surfaces it
 * under the id this tag names, so every id-keyed dedup downstream (`useChat`'s
 * `mergeMessage` and `onHistory`, `chatCache`) collapses it onto the original
 * instead of rendering the sender's own message twice. Carried in the MLS
 * message's tags rather than tracked in memory so it survives a reload, and so it
 * works when read back out of the engine by `getMessages`.
 */
export const RESENT_OF_TAG = "resent-of";

/**
 * A decrypted MLS message as the chat UI's `ChatMessage`. Pure, and shared by the
 * open 1:1 chat (`MlsChatSocket`) and the background inbox (`MlsPresence`), so both
 * produce the same id for the same message and a cache write from either is a
 * harmless upsert, never a second copy.
 */
export function mlsToChatMessage(m: {
  id: string;
  sender: string;
  content: string;
  tags?: string[][];
  createdAt: number;
}): ChatMessage {
  // `tags` is typed as always present, but a live-arrived message from the
  // wasm engine can hand back an object with the key omitted entirely (not
  // even `[]`) when there are no tags -- observed crashing every plain
  // text-only message received live (no crash from `loadHistory`'s
  // `getMessages` results, which apparently always include the key).
  // Default rather than assume, since the wasm JSON shape isn't ours to
  // guarantee at this boundary.
  const tags = m.tags ?? [];
  const attachments = tags
    .filter((t) => t[0] === "imeta")
    .map(parseImetaTag)
    .filter((a): a is ChatAttachment => a !== null);
  // A redelivery reports the id of the message it redelivers, so every
  // id-keyed dedup downstream treats it as the same message rather than a
  // second copy -- see RESENT_OF_TAG.
  const resentOf = tags.find((t) => t[0] === RESENT_OF_TAG)?.[1];
  return {
    id: resentOf && resentOf.length > 0 ? resentOf : m.id,
    conversation_id: -1,
    sender_user_id: m.sender,
    body: m.content,
    created_at: new Date(m.createdAt * 1000).toISOString(),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}
