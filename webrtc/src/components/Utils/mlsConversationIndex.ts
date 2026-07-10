import { openDB, deleteDB, type IDBPDatabase } from "idb";

/**
 * Per-user IndexedDB index of "last message preview + unread count per peer"
 * for the MLS chat transport (AD-65 M7). Mirrors `mlsStateCache.ts`'s pattern
 * (one database per npub, wiped on logout) but with one row per peer instead
 * of a single blob.
 *
 * Exists because MLS messages are decrypted entirely client-side over Nostr
 * relays and never touch the backend — the existing sidebar preview/unread
 * badge (built for the legacy WebSocket+Postgres transport) has nothing to
 * read for MLS conversations. This is the client-side equivalent, and by
 * design stores only what a one-line preview needs (never full history), and
 * per explicit product requirement, is NEVER sent to or stored on the backend.
 *
 * Every export feature-detects `indexedDB` and never throws: a cache failure
 * degrades to "no badge/preview," not a broken chat.
 */

export interface ConversationPreview {
  peerPubkeyHex: string;
  peerNpub: string;
  lastBody: string;
  lastAt: number;
  unreadCount: number;
}

const DB_VERSION = 1;
const STORE_NAME = "conversations";

const canUseIndexedDB = () => typeof indexedDB !== "undefined";

const dbName = (npub: string) => `mls-conversation-index-v${DB_VERSION}-${npub}`;

const openIndexDb = (npub: string): Promise<IDBPDatabase> =>
  openDB(dbName(npub), DB_VERSION, {
    upgrade(db) {
      db.createObjectStore(STORE_NAME, { keyPath: "peerPubkeyHex" });
    },
  });

/** Every known peer's preview/unread state for this npub, or [] if unavailable. */
export async function getConversationIndex(npub: string): Promise<ConversationPreview[]> {
  if (!canUseIndexedDB()) {
    return [];
  }
  try {
    const db = await openIndexDb(npub);
    const rows = await db.getAll(STORE_NAME);
    db.close();
    return rows as ConversationPreview[];
  } catch {
    return [];
  }
}

/**
 * Record an incoming message for `peerPubkeyHex`, updating the preview and
 * incrementing unread. Callers (the global inbox) are responsible for not
 * calling this for the conversation that's currently open.
 */
export async function recordIncomingMessage(
  npub: string,
  peerPubkeyHex: string,
  peerNpub: string,
  body: string,
  at: number,
): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    const db = await openIndexDb(npub);
    const existing = (await db.get(STORE_NAME, peerPubkeyHex)) as ConversationPreview | undefined;
    const next: ConversationPreview = {
      peerPubkeyHex,
      peerNpub,
      lastBody: body,
      lastAt: at,
      unreadCount: (existing?.unreadCount ?? 0) + 1,
    };
    await db.put(STORE_NAME, next);
    db.close();
  } catch {
    // Non-fatal; the message itself already reached the open chat, if any.
  }
}

/** Zero out unread for one peer (e.g. their chat was just opened). */
export async function markConversationRead(npub: string, peerPubkeyHex: string): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    const db = await openIndexDb(npub);
    const existing = (await db.get(STORE_NAME, peerPubkeyHex)) as ConversationPreview | undefined;
    if (existing && existing.unreadCount !== 0) {
      await db.put(STORE_NAME, { ...existing, unreadCount: 0 });
    }
    db.close();
  } catch {
    // Non-fatal.
  }
}

/** Wipe this npub's conversation index (e.g. on logout), matching `clearMlsStateCache`. */
export async function clearConversationIndex(npub: string): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    await deleteDB(dbName(npub));
  } catch {
    // Best-effort.
  }
}
