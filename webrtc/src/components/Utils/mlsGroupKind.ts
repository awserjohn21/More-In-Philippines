/**
 * mlsGroupKind — tells the 1:1 Messages chat's MLS groups apart from the video-room
 * chat's pairwise "line" groups.
 *
 * One shared engine (`mlsEngineShared.ts`) holds both kinds, and both are 2-member groups
 * with the same two people as admins, so membership alone can't separate them. Before
 * groups carried a kind, that let each chat adopt the other's groups: a replayed room-line
 * welcome hijacked a 1:1 conversation (observed live: lawyer and client each reporting a
 * working chat while sitting in different groups), and a room line could adopt a DM group.
 *
 * New groups carry their kind as the group name (`createGroup`'s `kind`, which the joiner
 * receives inside the welcome). Older groups are all named {@link DM_GROUP_NAME}, so a
 * pre-existing room group can only be recognised from what the PEER sent in it — see
 * {@link isRoomGroupForDm}.
 */

/** What a group is for — `createGroup`'s `kind`. */
export type MlsGroupKind = "dm" | "room";

/** Name of a 1:1 group, and of every group created before kinds existed. Mirrors
 * `DM_GROUP_NAME` in `mls-wasm/src/lib.rs`. */
export const DM_GROUP_NAME = "Direct message";
/** Name of a video-room line's group. Mirrors `ROOM_GROUP_NAME` in `mls-wasm/src/lib.rs`. */
export const ROOM_GROUP_NAME = "Room chat";

/** The group name `createGroup` stamps for `kind`. */
export function groupNameForKind(kind: MlsGroupKind): string {
  return kind === "room" ? ROOM_GROUP_NAME : DM_GROUP_NAME;
}

/**
 * Room-line confirmation challenge tags — see `mlsChatSocket.ts`'s `beginRoomConfirmation`.
 * `[ROOM_HELLO_TAG, nonce]` asks; `[ROOM_HELLO_ACK_TAG, nonce]` answers. Carried as
 * empty-body tagged messages, so they are stored in the group's history like any message.
 */
export const ROOM_HELLO_TAG = "room-hello";
export const ROOM_HELLO_ACK_TAG = "room-hello-ack";
/**
 * The 1:1 chat's delivery receipt: an empty-body message naming the id it acknowledges.
 * Only DM lines ever send one — room lines never ack — which is what makes it evidence of
 * a group's kind.
 */
export const ACK_OF_TAG = "ack-of";

type Tagged = { tags?: string[][] };

/** True if `m` is room challenge traffic (a hello or its answer). */
export function isRoomControlMessage(m: Tagged): boolean {
  return (m.tags ?? []).some((t) => t[0] === ROOM_HELLO_TAG || t[0] === ROOM_HELLO_ACK_TAG);
}

/** True if `m` is a 1:1 delivery receipt. */
export function isAckMessage(m: Tagged): boolean {
  return (m.tags ?? []).some((t) => t[0] === ACK_OF_TAG);
}

/**
 * The room-line test: the group's name says so. Synchronous and name-only on purpose —
 * room lines must take no extra awaits in their welcome path, whose ordering decides glare.
 * A room line only ever accepts a group that passes this.
 */
export function isRoomName(info: { name: string }): boolean {
  return info.name === ROOM_GROUP_NAME;
}

/**
 * The DM-line test: is this group a room line's, and so not a conversation to resume or
 * follow? True when it is named as one, or — for a pre-existing group, which carries the
 * old shared name — when the PEER has sent room challenge traffic in it and never a
 * delivery receipt.
 *
 * Peer-authored evidence, not "any room traffic": the old reverse leak let a room line
 * adopt a genuine DM group and challenge into it, so hellos alone would misclassify that
 * conversation. A genuine DM carries the peer's receipts; a room group never does. Our own
 * messages count for nothing either way: a DM line hijacked onto a room group acks the
 * peer's hellos itself.
 */
export function isRoomGroupForDm(
  info: { name: string },
  messages: ReadonlyArray<{ sender: string } & Tagged>,
  peerHex: string,
): boolean {
  if (isRoomName(info)) {
    return true;
  }
  let peerChallenged = false;
  for (const m of messages) {
    if (m.sender !== peerHex) continue;
    if (isAckMessage(m)) return false;
    if (isRoomControlMessage(m)) peerChallenged = true;
  }
  return peerChallenged;
}
