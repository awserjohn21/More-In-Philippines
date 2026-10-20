/**
 * Which 1:1 chats are on screen right now, keyed by the peer's hex pubkey, so `MlsPresence`
 * can skip its "New message received" pop-up for a chat the user is already looking at.
 * Counted rather than a flag: a booking drawer and the Messages page can show the same person.
 */
const openCounts = new Map<string, number>();

/** Marks a chat as on screen. The returned function unmarks it, and only ever once. */
export function markChatOpen(peerHex: string): () => void {
  openCounts.set(peerHex, (openCounts.get(peerHex) ?? 0) + 1);
  let unmarked = false;
  return () => {
    if (unmarked) return;
    unmarked = true;
    const remaining = (openCounts.get(peerHex) ?? 1) - 1;
    if (remaining > 0) {
      openCounts.set(peerHex, remaining);
    } else {
      openCounts.delete(peerHex);
    }
  };
}

export function isChatOpenWith(peerHex: string): boolean {
  return openCounts.has(peerHex);
}
