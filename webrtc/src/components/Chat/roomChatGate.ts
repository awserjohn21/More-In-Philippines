import type { LineStatus } from "../Utils/roomMlsManager";

export type EncryptionBadgeStatus =
  | "connecting"
  | "encrypted"
  /** Some lines are up and some aren't. Shown, but NOT sendable — see `roomChatGate`. */
  | "partial"
  /** Lines exist but none is open and none is still trying. Nothing to send to. */
  | "unreachable"
  /** Every relay in the fixed list failed its health check. A warning only. */
  | "degraded"
  /** No WebAssembly, or nothing to sign with (no key, or an extension chat can't use) — MLS can't run at all. */
  | "unavailable"
  /** Not on the MLS transport. */
  | "none";

export interface RoomChatGateInput {
  mlsSupported: boolean;
  /** Whether our own account key resolved (`resolveRoomChatOwnerKey()`, synchronous from the
   * stored nsec or extension pubkey) and the chat signer is usable. Deliberately NOT the in-memory auth store's
   * npub: that is empty after every hard reload until a token refresh lands, and
   * gating on it both mislabelled the pill "Unavailable" and opened the composer
   * during that window. */
  ownKeyResolved: boolean;
  relayDegraded: boolean;
  /** How many lines should be up — the other participants, clamped to MAX_LINES. */
  expectedLineCount: number;
  lineStatuses: ReadonlyMap<string, LineStatus>;
}

export interface RoomChatGate {
  badge: EncryptionBadgeStatus;
  canCompose: boolean;
}

/**
 * Decides what the MLS room chat's encryption pill says and whether the
 * composer is enabled. Pure, so every combination is unit-testable.
 *
 * The two answers are decided separately on purpose. The badge is a report
 * and may lead with a warning (`degraded`); `canCompose` enforces the product
 * rule that a message may only be sent when EVERY participant has an open
 * line. Partial delivery is the wrong failure for privileged conversation: the
 * sender believes the room has seen something one participant never received.
 * Letting a warning state short-circuit that rule is exactly how the composer
 * used to open while lines were still connecting.
 */
export function roomChatGate(input: RoomChatGateInput): RoomChatGate {
  const { mlsSupported, ownKeyResolved, relayDegraded, expectedLineCount, lineStatuses } = input;
  if (!mlsSupported || !ownKeyResolved) {
    return { badge: "unavailable", canCompose: false };
  }

  const statuses = [...lineStatuses.values()];
  const openCount = statuses.filter((s) => s === "open").length;
  // Alone in the room counts as "everyone connected": there is no one to miss
  // the message, and it is still shown locally.
  const allOpen = expectedLineCount === 0 || openCount >= expectedLineCount;

  let badge: EncryptionBadgeStatus;
  if (relayDegraded) badge = "degraded";
  else if (allOpen) badge = "encrypted";
  else if (openCount > 0) badge = "partial";
  else badge = statuses.some((s) => s === "connecting") ? "connecting" : "unreachable";

  return { badge, canCompose: allOpen };
}
