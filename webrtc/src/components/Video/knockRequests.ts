// The list of clients waiting at the lawyer's video room door. It decides when a new knock
// replaces an older row and when it is a second person. If it goes wrong the lawyer sees one
// waiting client where two are standing at the door, or the same person listed twice.
// This runs when the lawyer is in a session and a client knocks, or the server replays knocks.

export interface KnockRequest {
  peerId: string;
  displayName: string;
  /** The knocking account, when the server sent it; the display name is not unique. */
  userId?: number | null;
}

/**
 * Same peer: no change. Same account with a new peer id is a refresh, so it replaces its row.
 * The display name decides only when no account id came, because two people can both be
 * "Participant".
 */
export function mergeKnock(prev: KnockRequest[], incoming: KnockRequest): KnockRequest[] {
  if (prev.some((r) => r.peerId === incoming.peerId)) return prev;
  const sameClient = (r: KnockRequest) =>
    incoming.userId != null ? r.userId === incoming.userId : r.displayName === incoming.displayName;
  return [...prev.filter((r) => !sameClient(r)), incoming];
}
