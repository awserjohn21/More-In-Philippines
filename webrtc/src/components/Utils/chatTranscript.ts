/**
 * Renders the room chat as a plain-text transcript the lawyer can keep.
 *
 * Kept separate from Chat.tsx and free of DOM/React so the formatting is unit-testable:
 * a transcript of a privileged consultation is a record someone may rely on later, so its
 * shape is worth pinning in tests rather than eyeballing once.
 *
 * Deliberately attributes every line by name, including the exporter's own. The thread UI
 * says "You" because the reader is present; a file read six months later has no such
 * context, and "You: I advise against settling" is worthless in a record.
 */

/** One message, transport-agnostic. Both room chat transports narrow to this. */
export interface TranscriptMessage {
  /** Display name of the sender, already resolved from npub/peer id by the caller. */
  sender: string;
  text: string;
  /** Epoch ms. Absent when the transport did not carry a usable timestamp. */
  at?: number;
}

export interface TranscriptMeta {
  /** Room id from the URL — the only stable identifier the room surface has. */
  room: string;
  /** Host branding's product name. Defaults to the built-in one, so an unbranded instance
   *  produces exactly the file it always did. */
  productName?: string;
  /** Which transport produced these lines, so the reader knows what the encryption claim was. */
  transport: "yjs" | "mls";
  /** When the export was taken. Injected rather than read from the clock so tests are stable. */
  exportedAt: Date;
}

/** Used wherever branding has not been set. Mirrors BrandingState's own default. */
const DEFAULT_NAME = "MIL - Online";

/** `2026-09-22 14:03:07` in the exporter's own timezone — a record is read by a human, locally. */
function stamp(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "??:??:??";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * A message body may contain newlines. Indenting continuations keeps one logical message
 * visually one block, so a multi-line paragraph can't be mistaken for several messages
 * from different people.
 */
function indentContinuations(text: string): string {
  return text.replace(/\r\n/g, "\n").split("\n").join("\n    ");
}

export function buildChatTranscript(messages: TranscriptMessage[], meta: TranscriptMeta): string {
  const header = [
    `${meta.productName?.trim() || DEFAULT_NAME} — session chat transcript`,
    "PRIVILEGED & CONFIDENTIAL — attorney-client communication.",
    "",
    `Room:       ${meta.room}`,
    `Exported:   ${stamp(meta.exportedAt.getTime())} (${meta.exportedAt.toISOString()})`,
    `Transport:  ${meta.transport === "mls" ? "MLS — end-to-end encrypted" : "Yjs — transport-encrypted (TLS) only"}`,
    `Messages:   ${messages.length}`,
    "",
    // The room chat is not persisted server-side on either transport, so this file is the
    // only copy that will exist. Say so, rather than letting someone assume it can be re-pulled.
    "This transcript is generated in the browser from the messages this participant",
    "received. It is not a server-side record and cannot be regenerated later.",
    "",
    "-".repeat(72),
    "",
  ].join("\n");

  if (messages.length === 0) {
    return `${header}(No messages were sent in this session.)\n`;
  }

  const body = messages
    .map((m) => {
      const when = m.at === undefined ? "" : `[${stamp(m.at)}] `;
      return `${when}${m.sender}:\n    ${indentContinuations(m.text)}`;
    })
    .join("\n\n");

  return `${header}${body}\n`;
}

/** `autodrafter-chat-<room>-20260922-1403.txt`. Room ids can carry path characters, so trim. */
export function transcriptFileName(room: string, exportedAt: Date, productName?: string): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const d = exportedAt;
  // Collapse and trim the substituted dashes before the emptiness test: a room id of only
  // rejected characters would otherwise sanitize to "---", which is truthy and so would
  // slip past the fallback into a filename made of punctuation.
  const safeRoom =
    room
      .replace(/[/\\?%*:|"<>\s]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "session";
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const brand =
    (productName ?? DEFAULT_NAME)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24) || DEFAULT_NAME.toLowerCase();
  return `${brand}-chat-${safeRoom}-${ts}.txt`;
}
