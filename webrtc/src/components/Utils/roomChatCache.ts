import { openDB, deleteDB, type IDBPDatabase } from "idb";
import type { RoomChatMessage } from "./roomMlsManager";

/**
 * Per-room IndexedDB persistence for the lawyer's video-room chat history.
 * Mirrors `chatCache.ts`'s pattern directly — one database per room_id (so
 * "cleared on End Session" is just "delete this database," no filtering
 * needed), feature-detected, never throws: a persistence failure degrades to
 * "no history," never a broken chat. Only ever called for the lawyer role
 * (gated by the caller); this module has no role awareness of its own.
 *
 * Plain IndexedDB rather than SQLite-via-WASM: for this data shape (a flat
 * per-room message log, no relational queries) SQLite added a WASM load, a
 * re-serialize-the-whole-database write on every message, and a dependency
 * to maintain, for identical capability — IndexedDB's native transactions
 * write one row at a time with none of that overhead.
 */

const DB_VERSION = 1;
const STORE_NAME = "messages";
const MAX_STORED_MESSAGES = 500;

const log = (...args: unknown[]) => console.debug("[room-chat-cache]", ...args);

const canUseIndexedDB = () => typeof indexedDB !== "undefined";

const dbName = (roomId: string) => `room-chat-cache-v${DB_VERSION}-${roomId}`;

const openCacheDb = (roomId: string): Promise<IDBPDatabase> =>
  openDB(dbName(roomId), DB_VERSION, {
    upgrade(db) {
      const store = db.createObjectStore(STORE_NAME, { keyPath: "storageId" });
      store.createIndex("by_created_at", "created_at");
    },
  });

/** A real MLS-confirmed message carries a genuine, globally-unique Nostr
 * event id (a hex string) — safe to use directly as the storage key, and
 * doing so makes a retried persist of the same message idempotent. The
 * "alone in the room, nothing to confirm it" case instead carries a
 * synthetic local counter id (a negative number, see nextTempId in
 * roomMlsManager.ts) that resets to -1 on every reload/reconstruction — NOT
 * durable, and would silently overwrite an earlier stored message sharing
 * the same counter value. Generate a fresh unique key for those. */
const storageIdFor = (message: RoomChatMessage): string =>
  typeof message.id === "number" ? crypto.randomUUID() : String(message.id);

/** All stored messages for `roomId`, oldest first, or [] if unavailable/empty. */
export async function getRoomChatHistory(roomId: string): Promise<RoomChatMessage[]> {
  if (!canUseIndexedDB()) {
    log("IndexedDB unavailable — skipping history restore");
    return [];
  }
  try {
    const db = await openCacheDb(roomId);
    const rows = await db.getAllFromIndex(STORE_NAME, "by_created_at");
    db.close();
    const messages = rows.map((row) => {
      const message = { ...row } as RoomChatMessage & { storageId?: string };
      delete message.storageId;
      return message as RoomChatMessage;
    });
    if (messages.length === 0) {
      log(`no history to restore for room ${roomId}`);
    } else {
      log(`restored ${messages.length} message(s) for room ${roomId}`);
    }
    return messages;
  } catch (err) {
    log(`failed to restore history for room ${roomId}:`, err);
    return [];
  }
}

/** Appends one message. Best-effort, non-fatal. */
export async function appendRoomChatMessage(roomId: string, message: RoomChatMessage): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  const storageId = storageIdFor(message);
  try {
    const db = await openCacheDb(roomId);
    await db.put(STORE_NAME, { ...message, storageId });
    await trimToRetentionCap(db);
    db.close();
    log(`persisted message ${storageId} (in-memory id ${message.id}) for room ${roomId}: "${message.body.slice(0, 40)}"`);
  } catch (err) {
    // Cache write failures are non-fatal; the in-memory chat still works.
    log(`failed to persist message ${message.id} for room ${roomId}:`, err);
  }
}

async function trimToRetentionCap(db: IDBPDatabase): Promise<void> {
  const rows = await db.getAllFromIndex(STORE_NAME, "by_created_at");
  const overflow = rows.length - MAX_STORED_MESSAGES;
  if (overflow <= 0) {
    return;
  }
  const tx = db.transaction(STORE_NAME, "readwrite");
  for (const row of rows.slice(0, overflow)) {
    await tx.store.delete((row as { storageId: string }).storageId);
  }
  await tx.done;
}

/** Wipes this room's persisted chat history (called on explicit End Session). */
export async function clearRoomChatHistory(roomId: string): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    await deleteDB(dbName(roomId));
    log(`cleared persisted history for room ${roomId}`);
  } catch (err) {
    // Best-effort; nothing else to do if the delete itself fails.
    log(`failed to clear persisted history for room ${roomId}:`, err);
  }
}
