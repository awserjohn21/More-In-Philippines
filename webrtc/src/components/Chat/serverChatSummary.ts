// What the server's chat table says about a conversation, for the chat list's preview and unread
// count, and for the unread badge in the top bar.
//
// This runs when a client or lawyer opens their Messages page or any page with the top bar. It
// goes wrong as: a conversation preview showing a message that isn't in the conversation when
// opened, or an unread badge for a message that can't be found.

/** The fields of a `/api/chat/conversations` row this reads. */
export interface ServerChatRow {
  peer_user_id: number | null;
  last_message_at?: string | null;
  last_message_body?: string | null;
  last_message_sender_user_id?: number | null;
  unread_count?: number | null;
}

export interface ServerChatSummary {
  lastMessageAt: string | null;
  lastBody: string | null;
  lastMessageIsMine: boolean;
  unread: number;
}

/**
 * The server table's preview and unread count, or nothing in the end-to-end modes. There the
 * conversation never reaches the server: the only rows that ever landed in that table were
 * app-written notices the open conversation cannot show, so trusting it put a preview and an
 * unread badge on messages nobody could read. The local encrypted cache supplies both instead.
 */
export function serverChatSummary(
  row: ServerChatRow,
  transport: 'websocket' | 'nostr' | 'mls',
): ServerChatSummary {
  if (transport !== 'websocket') {
    return { lastMessageAt: null, lastBody: null, lastMessageIsMine: false, unread: 0 };
  }
  const sender = row.last_message_sender_user_id ?? null;
  return {
    lastMessageAt: row.last_message_at ?? null,
    lastBody: row.last_message_body ?? null,
    lastMessageIsMine: sender !== null && sender !== row.peer_user_id,
    unread: row.unread_count ?? 0,
  };
}
