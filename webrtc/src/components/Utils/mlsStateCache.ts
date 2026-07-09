import { openDB, deleteDB, type IDBPDatabase } from "idb";

/**
 * Per-user IndexedDB persistence for the MLS engine's exported snapshot
 * (AD-65 M2 phase 5) — mirrors `chatCache.ts`'s pattern: one database per
 * npub (name includes the npub), so "cleared on logout" and cross-user
 * isolation on a shared device are both just "delete this database."
 *
 * Unlike `chatCache.ts` (many rows, one per message), this is a single blob:
 * the whole MLS engine's state is one exported snapshot, overwritten on every
 * save. There's no history to keep — only the latest snapshot matters.
 *
 * Every export feature-detects `indexedDB` and never throws: the cache is a
 * nice-to-have, so any failure (quota, private-mode, missing API in a test
 * environment) degrades to "no cache," not a broken chat — a reload just
 * falls back to starting the MLS engine empty, the same as before this work.
 */

const DB_VERSION = 1;
const STORE_NAME = "snapshot";
const RECORD_KEY = "current";

const canUseIndexedDB = () => typeof indexedDB !== "undefined";

const dbName = (npub: string) => `mls-cache-v${DB_VERSION}-${npub}`;

const openCacheDb = (npub: string): Promise<IDBPDatabase> =>
  openDB(dbName(npub), DB_VERSION, {
    upgrade(db) {
      db.createObjectStore(STORE_NAME);
    },
  });

/** The last snapshot saved for this npub, or null if there isn't one / the cache is unavailable. */
export async function getCachedMlsSnapshot(npub: string): Promise<string | null> {
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const db = await openCacheDb(npub);
    const value = await db.get(STORE_NAME, RECORD_KEY);
    db.close();
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Overwrite the saved snapshot for this npub. */
export async function putCachedMlsSnapshot(npub: string, snapshotHex: string): Promise<void> {
  if (!canUseIndexedDB() || snapshotHex.length === 0) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, snapshotHex, RECORD_KEY);
    db.close();
  } catch {
    // Cache write failures are non-fatal; the in-memory engine still works.
  }
}

/** Wipe this npub's cached MLS state (e.g. on logout), matching `clearChatCache`. */
export async function clearMlsStateCache(npub: string): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    await deleteDB(dbName(npub));
  } catch {
    // Best-effort; nothing else to do if the delete itself fails.
  }
}
