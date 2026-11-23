import { openDB, deleteDB, type IDBPDatabase } from "idb";
import type { Rumor } from "./chatSigner";

/**
 * Per-user IndexedDB persistence for the MLS engine's exported snapshot
 * (AD-65 M2 phase 5) — mirrors `chatCache.ts`'s pattern: one database per
 * npub (name includes the npub), so "cleared on logout" and cross-user
 * isolation on a shared device are both just "delete this database."
 *
 * Unlike `chatCache.ts` (many rows, one per message), the snapshot is a single
 * blob: the whole MLS engine's state is one exported snapshot, overwritten on
 * every save. There's no history to keep — only the latest snapshot matters.
 *
 * The same store also holds one small pointer per peer — "which MLS group is
 * the live conversation with this peer" — under a separate key prefix. It
 * lives here rather than in its own database precisely so it can never drift
 * out of sync with the snapshot it describes: both are written to the same
 * per-npub database and both vanish together when logout deletes it. (Adding
 * a second object store would mean bumping `DB_VERSION`, which is baked into
 * the database *name* below, i.e. discarding every existing user's MLS state
 * on upgrade.)
 *
 * Every export feature-detects `indexedDB` and never throws: the cache is a
 * nice-to-have, so any failure (quota, private-mode, missing API in a test
 * environment) degrades to "no cache," not a broken chat — a reload just
 * falls back to starting the MLS engine empty, the same as before this work.
 */

const DB_VERSION = 1;
const STORE_NAME = "snapshot";
const RECORD_KEY = "current";
/**
 * Key prefix for the per-peer active-group pointer. Namespaced so it can
 * never collide with {@link RECORD_KEY}, and keyed by the peer's hex pubkey
 * (not npub) to match what `MlsChatSocket` works in internally.
 */
const ACTIVE_GROUP_KEY_PREFIX = "active-group:";
const DEVICE_ID_KEY = "device-id";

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

/**
 * The MLS group id last resolved as the live conversation with `peerPubkeyHex`,
 * or null if there isn't one / the cache is unavailable.
 *
 * Why this is persisted at all: once a peer has ever logged back in with wiped
 * local state, they create a brand-new group with us and abandon the old one —
 * and the abandoned group stays in our own engine forever, with the exact same
 * two members. `session.getGroups()` cannot distinguish them: its order comes
 * from an LRU cache that a snapshot round-trip rebuilds from a `HashMap`
 * (`mls-wasm/src/storage/snapshot.rs`), so it is effectively arbitrary after a
 * reload. Picking the wrong one leaves a chat that looks connected while
 * incoming messages route to no listener and outgoing ones go to a group the
 * peer isn't reading. This pointer records the decision that was actually made,
 * so a reload resumes the same group instead of re-rolling the dice.
 */
export async function getCachedActiveGroupId(npub: string, peerPubkeyHex: string): Promise<string | null> {
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const db = await openCacheDb(npub);
    const value = await db.get(STORE_NAME, `${ACTIVE_GROUP_KEY_PREFIX}${peerPubkeyHex}`);
    db.close();
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Record which MLS group is the live conversation with `peerPubkeyHex`. */
export async function putCachedActiveGroupId(
  npub: string,
  peerPubkeyHex: string,
  mlsGroupId: string,
): Promise<void> {
  if (!canUseIndexedDB() || mlsGroupId.length === 0) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, mlsGroupId, `${ACTIVE_GROUP_KEY_PREFIX}${peerPubkeyHex}`);
    db.close();
  } catch {
    // Cache write failures are non-fatal; this session already knows its group.
  }
}

/**
 * A 1:1 room and when it came about (unix seconds): `invite:` for the latest invitation from a
 * peer, `created:` for the latest room this account built with them. They let a chat that
 * was closed when the peer rebuilt still move to the room the peer is in, and let both sides
 * agree on one room when they built two at once (see `mlsChatSocket.followRecordedInvite`).
 */
export interface PeerRoomRecord {
  groupId: string;
  at: number;
  /**
   * `created:` only: the other person's key was live (published in the last few minutes) when
   * this room was built. A room built from an older key may be one they can't read, because a
   * logout deleted it, so only a live-key room is protected by the two-rooms tie-break.
   */
  liveKey?: boolean;
}

const INVITE_KEY_PREFIX = "invite:";
const CREATED_KEY_PREFIX = "created:";

async function getPeerRoomRecord(npub: string, key: string): Promise<PeerRoomRecord | null> {
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const db = await openCacheDb(npub);
    const value = (await db.get(STORE_NAME, key)) as Partial<PeerRoomRecord> | undefined;
    db.close();
    if (!value || typeof value.groupId !== "string" || typeof value.at !== "number") return null;
    return typeof value.liveKey === "boolean"
      ? { groupId: value.groupId, at: value.at, liveKey: value.liveKey }
      : { groupId: value.groupId, at: value.at };
  } catch {
    return null;
  }
}

async function putPeerRoomRecord(npub: string, key: string, record: PeerRoomRecord): Promise<void> {
  if (!canUseIndexedDB() || record.groupId.length === 0) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, record, key);
    db.close();
  } catch {
    // Non-fatal: the chat still works, it just can't recover a closed-chat rebuild by itself.
  }
}

export const getCachedPeerInvite = (npub: string, peerPubkeyHex: string) =>
  getPeerRoomRecord(npub, `${INVITE_KEY_PREFIX}${peerPubkeyHex}`);
export const putCachedPeerInvite = (npub: string, peerPubkeyHex: string, record: PeerRoomRecord) =>
  putPeerRoomRecord(npub, `${INVITE_KEY_PREFIX}${peerPubkeyHex}`, record);
export const getCachedCreatedGroup = (npub: string, peerPubkeyHex: string) =>
  getPeerRoomRecord(npub, `${CREATED_KEY_PREFIX}${peerPubkeyHex}`);
export const putCachedCreatedGroup = (npub: string, peerPubkeyHex: string, record: PeerRoomRecord) =>
  putPeerRoomRecord(npub, `${CREATED_KEY_PREFIX}${peerPubkeyHex}`, record);

const LEFT_OUT_KEY_PREFIX = "left-out:";

/**
 * The newest invitation from a peer into a room this device is not in, and whether a room that
 * includes it has since been built. Relays and the unwrap cache replay invitations on every
 * reload, so without `answered` each reload would build another room.
 */
export interface LeftOutRecord {
  at: number;
  answered: boolean;
}

export async function getLeftOut(npub: string, peerPubkeyHex: string): Promise<LeftOutRecord | null> {
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const db = await openCacheDb(npub);
    const value = (await db.get(STORE_NAME, `${LEFT_OUT_KEY_PREFIX}${peerPubkeyHex}`)) as Partial<LeftOutRecord> | undefined;
    db.close();
    return value && typeof value.at === "number" ? { at: value.at, answered: value.answered === true } : null;
  } catch {
    return null;
  }
}

/** Notes an invitation that left this device out; never moves backwards. Returns the record as stored. */
export async function putLeftOut(npub: string, peerPubkeyHex: string, at: number): Promise<LeftOutRecord | null> {
  const known = await getLeftOut(npub, peerPubkeyHex);
  if (known && known.at >= at) return known;
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const record: LeftOutRecord = { at, answered: false };
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, record, `${LEFT_OUT_KEY_PREFIX}${peerPubkeyHex}`);
    db.close();
    return record;
  } catch {
    // Non-fatal: the chat keeps working, it just can't recover this once without a reload.
    return null;
  }
}

/** A room including every live device now exists, so any invitation noted up to `upToAt` is settled. */
export async function markLeftOutAnswered(npub: string, peerPubkeyHex: string, upToAt: number): Promise<void> {
  const known = await getLeftOut(npub, peerPubkeyHex);
  if (!known || known.answered || known.at > upToAt || !canUseIndexedDB()) return;
  try {
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, { at: known.at, answered: true }, `${LEFT_OUT_KEY_PREFIX}${peerPubkeyHex}`);
    db.close();
  } catch {
    // Non-fatal: costs at most one more rebuild after a reload.
  }
}

const ROOM_DEVICES_KEY_PREFIX = "room-devices:";

/**
 * Which of the peer's devices the current 1:1 room was built with, or held when this device first
 * checked it. The room itself doesn't record device ids, and without this a reinstalled phone,
 * which can no longer read the room, looks the same as the phone that could.
 */
export interface RoomDevicesRecord {
  groupId: string;
  deviceIds: string[];
}

export async function getRoomDevices(npub: string, peerPubkeyHex: string): Promise<RoomDevicesRecord | null> {
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const db = await openCacheDb(npub);
    const value = (await db.get(STORE_NAME, `${ROOM_DEVICES_KEY_PREFIX}${peerPubkeyHex}`)) as
      | Partial<RoomDevicesRecord>
      | undefined;
    db.close();
    if (
      !value ||
      typeof value.groupId !== "string" ||
      !Array.isArray(value.deviceIds) ||
      !value.deviceIds.every((id) => typeof id === "string")
    ) {
      return null;
    }
    return { groupId: value.groupId, deviceIds: value.deviceIds };
  } catch {
    return null;
  }
}

export async function putRoomDevices(npub: string, peerPubkeyHex: string, record: RoomDevicesRecord): Promise<void> {
  if (!canUseIndexedDB() || record.groupId.length === 0) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, record, `${ROOM_DEVICES_KEY_PREFIX}${peerPubkeyHex}`);
    db.close();
  } catch {
    // Non-fatal: the next check writes it again, and only then can a new device be noticed.
  }
}

/** This install's device id for the account. Kept with the chat keys, so a logout (which
 * deletes them) makes the next login a new device, which it is. */
export async function getCachedDeviceId(npub: string): Promise<string | null> {
  if (!canUseIndexedDB()) {
    return null;
  }
  try {
    const db = await openCacheDb(npub);
    const value = await db.get(STORE_NAME, DEVICE_ID_KEY);
    db.close();
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export async function putCachedDeviceId(npub: string, deviceId: string): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    await db.put(STORE_NAME, deviceId, DEVICE_ID_KEY);
    db.close();
  } catch {
    // Best-effort, like the snapshot: a lost id only makes the next start a new device.
  }
}

/**
 * Gift wraps this account already opened, keyed by wrap id: the invitation inside, or null for
 * one that wasn't ours. A reload replays days of wraps, and opening each again costs two
 * extension round trips for a NIP-07 login. Only invitations are kept: anything else (another
 * app's DM to this account) is stored as null, never its content.
 */
const UNWRAP_KEY_PREFIX = "unwrapped:";

interface UnwrapRecord {
  /** The wrap's own `created_at`, which the inbox subscription's `since` filters on. */
  wrapCreatedAt: number;
  rumorJson: string | null;
}

/** The invitation a wrap held, null if it wasn't ours, or undefined if it hasn't been opened. */
export async function getCachedUnwrap(npub: string, wrapId: string): Promise<Rumor | null | undefined> {
  if (!canUseIndexedDB()) {
    return undefined;
  }
  try {
    const db = await openCacheDb(npub);
    const value = (await db.get(STORE_NAME, `${UNWRAP_KEY_PREFIX}${wrapId}`)) as UnwrapRecord | undefined;
    db.close();
    if (!value) return undefined;
    return value.rumorJson === null ? null : (JSON.parse(value.rumorJson) as Rumor);
  } catch {
    return undefined;
  }
}

export async function putCachedUnwrap(
  npub: string,
  wrapId: string,
  wrapCreatedAt: number,
  rumor: Rumor | null,
): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    const record: UnwrapRecord = { wrapCreatedAt, rumorJson: rumor === null ? null : JSON.stringify(rumor) };
    await db.put(STORE_NAME, record, `${UNWRAP_KEY_PREFIX}${wrapId}`);
    db.close();
  } catch {
    // Best-effort: a lost record only means that wrap is opened again next time.
  }
}

/** Drop records for wraps older than `sinceS`, which the inbox no longer asks relays for. */
export async function pruneCachedUnwraps(npub: string, sinceS: number): Promise<void> {
  if (!canUseIndexedDB()) {
    return;
  }
  try {
    const db = await openCacheDb(npub);
    const range = IDBKeyRange.bound(UNWRAP_KEY_PREFIX, `${UNWRAP_KEY_PREFIX}\uffff`);
    const tx = db.transaction(STORE_NAME, "readwrite");
    for (let cursor = await tx.store.openCursor(range); cursor; cursor = await cursor.continue()) {
      if ((cursor.value as UnwrapRecord).wrapCreatedAt < sinceS) await cursor.delete();
    }
    await tx.done;
    db.close();
  } catch {
    // Best-effort, like every write here.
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
