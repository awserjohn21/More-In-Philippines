import { openDB, deleteDB, type IDBPDatabase } from "idb";
import { nip19, getPublicKey } from "nostr-tools";
import type { RoomChatMessage } from "./roomMlsManager";
import { getNamespacedAccountInfo } from "./AuthContext";

/**
 * Per-room IndexedDB persistence for the lawyer's video-room chat history.
 * Mirrors `chatCache.ts`'s pattern — one database per (owner, room_id, epoch),
 * so "cleared on End Session" is just "delete these databases," no filtering
 * needed — feature-detected, never throws: a persistence failure degrades to
 * "no history," never a broken chat. Only ever called for the lawyer role
 * (gated by the caller); this module has no role awareness of its own.
 *
 * The owner key is part of the database name for the same reason
 * `chatCache.ts` keys on npub: these rows are decrypted privileged chat, and
 * on a shared device the next account to open the same room id must not
 * inherit them. Databases written before that key existed use the old
 * un-namespaced name and are simply never opened again — they belong to an
 * indeterminate account, so adopting them for whoever logs in next is exactly
 * the leak this prevents.
 *
 * The session epoch is part of the name too. History is meant to last exactly
 * as long as the session: the server bumps `rooms.session_epoch` only when a
 * session ends (End Session, the absent-host sweep, the time limit), never on a
 * join, leave or reload. A lawyer present at the end wipes their copy through
 * End Session, but one who wasn't — tab closed, crashed, left and let it
 * expire — used to get the previous client's chat restored into the next
 * consultation, because the name was the room alone. With the epoch in the
 * name an ended session's rows are simply never opened again, and
 * `sweepStaleRoomChatHistory` deletes them the next time the room opens.
 *
 * Plain IndexedDB rather than SQLite-via-WASM: for this data shape (a flat
 * per-room message log, no relational queries) SQLite added a WASM load, a
 * re-serialize-the-whole-database write on every message, and a dependency
 * to maintain, for identical capability — IndexedDB's native transactions
 * write one row at a time with none of that overhead.
 */

/** Schema version passed to `openDB`. Unrelated to the `v2` in the name, which
 * versions the naming scheme. */
const DB_VERSION = 1;
const NAME_PREFIX = "room-chat-cache-v2";
/** Names used before the epoch (and, before that, the owner) joined the name.
 * Only ever deleted, never read — see the module comment. */
const LEGACY_PREFIX = "room-chat-cache-v1";
const STORE_NAME = "messages";
const MAX_STORED_MESSAGES = 500;

const log = (...args: unknown[]) => console.debug("[room-chat-cache]", ...args);

const canUseIndexedDB = () => typeof indexedDB !== "undefined";

/**
 * Which account these rows belong to: the owner's pubkey hex, derived from
 * the stored nsec — the same account source `MlsChatSocket` reads, so it
 * resolves synchronously and agrees with whatever identity the chat itself is
 * running as, with no dependence on the in-memory auth store (which is empty
 * until an async refresh lands after a reload).
 *
 * Null when there's no usable key — a NIP-07 signer, or no session. Callers
 * skip persistence entirely in that case rather than falling back to a shared
 * name, which would recreate the cross-account pooling this key exists to stop.
 */
export function resolveRoomChatOwnerKey(): string | null {
  try {
    const { nsec } = getNamespacedAccountInfo();
    if (typeof nsec !== "string") {
      return null;
    }
    const decoded = nip19.decode(nsec);
    return decoded.type === "nsec" ? getPublicKey(decoded.data as Uint8Array) : null;
  } catch {
    return null;
  }
}

/** Everything before the epoch. The trailing `-` matters: without it room 12's
 * prefix would also match room 123's databases. */
const roomPrefix = (ownerKey: string, roomId: string) => `${NAME_PREFIX}-${ownerKey}-${roomId}-`;

const dbName = (ownerKey: string, roomId: string, epoch: number) => `${roomPrefix(ownerKey, roomId)}${epoch}`;

const legacyDbNames = (ownerKey: string, roomId: string) => [
  `${LEGACY_PREFIX}-${ownerKey}-${roomId}`,
  `${LEGACY_PREFIX}-${roomId}`,
];

/** The epoch in `name` if it is one of this owner's databases for this room,
 * else null. Requires the remainder to be all digits, so a room whose id merely
 * starts with this one (`abc` vs `abc-5`) never matches. */
const epochOf = (name: string, ownerKey: string, roomId: string): number | null => {
  const prefix = roomPrefix(ownerKey, roomId);
  if (!name.startsWith(prefix)) {
    return null;
  }
  const rest = name.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : null;
};

/** The last epoch each (owner, room) was opened under in this tab — the
 * fallback for `clearRoomChatHistory` where `indexedDB.databases()` can't
 * enumerate what exists. Keyed `${ownerKey}|${roomId}`. */
const lastOpenedEpoch = new Map<string, number>();

/** Every database name that exists, or null where the browser can't enumerate them. */
async function listDatabaseNames(): Promise<string[] | null> {
  if (typeof indexedDB.databases !== "function") {
    return null;
  }
  try {
    const dbs = await indexedDB.databases();
    return dbs.map((d) => d.name).filter((n): n is string => typeof n === "string");
  } catch {
    return null;
  }
}

/** Deletes `names`, best-effort. `deleteDB` on a name that doesn't exist is a
 * harmless no-op, so the legacy names can be passed unconditionally. */
async function deleteNames(names: string[], roomId: string, why: string): Promise<void> {
  const results = await Promise.all(
    names.map((name) =>
      deleteDB(name).then(
        () => true,
        (err) => {
          log(`failed to delete a history database for room ${roomId}:`, err);
          return false;
        },
      ),
    ),
  );
  log(`${why}: deleted ${results.filter(Boolean).length}/${names.length} history database(s) for room ${roomId}`);
}

const openCacheDb = (ownerKey: string, roomId: string, epoch: number): Promise<IDBPDatabase> =>
  openDB(dbName(ownerKey, roomId, epoch), DB_VERSION, {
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

/** All stored messages for (`ownerKey`, `roomId`, `epoch`), oldest first, or [] if unavailable/empty. */
export async function getRoomChatHistory(ownerKey: string, roomId: string, epoch: number): Promise<RoomChatMessage[]> {
  if (!canUseIndexedDB()) {
    log("IndexedDB unavailable — skipping history restore");
    return [];
  }
  let db: IDBPDatabase | null = null;
  try {
    db = await openCacheDb(ownerKey, roomId, epoch);
    const rows = await db.getAllFromIndex(STORE_NAME, "by_created_at");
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
  } finally {
    // In `finally` so a throwing read can't leak the connection: an open
    // handle makes the `deleteDB` in clearRoomChatHistory block forever,
    // which would silently turn End Session's history wipe into a no-op.
    db?.close();
  }
}

/** Appends one message. Best-effort, non-fatal. */
export async function appendRoomChatMessage(
  ownerKey: string,
  roomId: string,
  epoch: number,
  message: RoomChatMessage,
): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  const storageId = storageIdFor(message);
  let db: IDBPDatabase | null = null;
  try {
    db = await openCacheDb(ownerKey, roomId, epoch);
    await db.put(STORE_NAME, { ...message, storageId });
    await trimToRetentionCap(db);
    log(`persisted message ${storageId} (in-memory id ${message.id}) for room ${roomId}: "${message.body.slice(0, 40)}"`);
  } catch (err) {
    // Cache write failures are non-fatal; the in-memory chat still works.
    log(`failed to persist message ${message.id} for room ${roomId}:`, err);
  } finally {
    db?.close();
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

/**
 * Deletes this owner's history for this room from every epoch except
 * `currentEpoch`, plus the legacy pre-epoch names. Called when the room opens,
 * so a session that ended while the lawyer was away is gone before anything
 * could restore it. Deletion only, never adoption.
 *
 * Also records `currentEpoch` as the fallback target for `clearRoomChatHistory`.
 *
 * A message saved in the instant after End Session deleted its database
 * recreates it under the ended epoch; that stray copy is removed here the next
 * time the room opens, so the race needs no handling of its own.
 */
export async function sweepStaleRoomChatHistory(ownerKey: string, roomId: string, currentEpoch: number): Promise<void> {
  lastOpenedEpoch.set(`${ownerKey}|${roomId}`, currentEpoch);
  if (!canUseIndexedDB()) {
    return;
  }
  const names = await listDatabaseNames();
  const stale = (names ?? []).filter((name) => {
    const epoch = epochOf(name, ownerKey, roomId);
    return epoch !== null && epoch !== currentEpoch;
  });
  if (names === null) {
    log(`indexedDB.databases() unavailable — can only remove legacy names for room ${roomId}`);
  }
  await deleteNames([...stale, ...legacyDbNames(ownerKey, roomId)], roomId, "sweep");
}

/** Wipes this owner's persisted chat history for this room, every epoch (explicit End Session). */
export async function clearRoomChatHistory(ownerKey: string, roomId: string): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  const names = await listDatabaseNames();
  let targets: string[];
  if (names !== null) {
    targets = names.filter((name) => epochOf(name, ownerKey, roomId) !== null);
  } else {
    // Can't enumerate: fall back to the epoch this tab opened the room under.
    // Any older epoch left behind is removed by the next sweep.
    const epoch = lastOpenedEpoch.get(`${ownerKey}|${roomId}`);
    targets = epoch === undefined ? [] : [dbName(ownerKey, roomId, epoch)];
  }
  await deleteNames([...targets, ...legacyDbNames(ownerKey, roomId)], roomId, "clear");
}
