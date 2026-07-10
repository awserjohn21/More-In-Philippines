/**
 * A persistent, app-wide MLS inbox (AD-65 M7), started once per logged-in
 * session independent of any specific chat window being open — the missing
 * piece behind "no notification unless the chat is open" (Gap 1) and "the
 * sidebar preview doesn't update" for the MLS transport, whose messages never
 * touch the backend at all.
 *
 * Deliberately its OWN inbox subscription (via `mlsTransport.openInbox`),
 * running alongside whatever per-conversation `MlsChatSocket` inbox happens to
 * also be open — not a shared/multiplexed one. Both `mdk-core`'s
 * `process_welcome` and `process_message` dedup by the real event id (verified
 * by reading `mdk-core`'s source), so a message or welcome landing in two
 * independent inbox subscriptions at once is safe, just a little redundant
 * work — far simpler and lower-risk than unifying subscription lifecycles
 * under a deadline.
 */
import { getSharedMlsSession } from "./mlsEngineShared";
import type { Inbox } from "./mlsTransport";
import { fetchDmRelays, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { recordIncomingMessage } from "./mlsConversationIndex";

interface RunningInbox {
  nsec: string;
  ownNpub: string;
  inbox: Inbox;
}

let running: RunningInbox | null = null;
/** The peer whose chat is currently open — messages from them aren't "unread". */
let activePeerPubkeyHex: string | null = null;

/** Call when a specific conversation's chat window opens. */
export function markPeerActive(peerPubkeyHex: string): void {
  activePeerPubkeyHex = peerPubkeyHex;
}

/** Call when that conversation's chat window closes. */
export function markPeerInactive(peerPubkeyHex: string): void {
  if (activePeerPubkeyHex === peerPubkeyHex) {
    activePeerPubkeyHex = null;
  }
}

async function npubFromHex(pubkeyHex: string): Promise<string> {
  const { nip19 } = await import("nostr-tools");
  return nip19.npubEncode(pubkeyHex);
}

/**
 * Union of this user's own DM relays and every existing group's peer's DM
 * relays (falls back to `DEFAULT_RELAYS`), so the one inbox subscription
 * plausibly covers every conversation's relays — mirrors
 * `MlsChatSocket.resolveRelays`'s per-pair logic, just unioned across every
 * peer this engine already has a group with.
 */
async function resolveGlobalRelays(ownPubkeyHex: string, peerPubkeyHexes: string[]): Promise<string[]> {
  const lists = await Promise.all([ownPubkeyHex, ...peerPubkeyHexes].map((hex) => fetchDmRelays(hex)));
  const merged = [...new Set(lists.flat())];
  return merged.length > 0 ? merged : DEFAULT_RELAYS;
}

/**
 * Start the global inbox for this session, if not already running for this
 * `nsec`. Idempotent — safe to call from multiple mount points (e.g. both
 * `AdminMain` and `LawyerMessages`); the second+ call is a no-op.
 */
export async function startGlobalMlsInbox(nsec: string, ownNpub: string): Promise<void> {
  if (running && running.nsec === nsec) {
    return;
  }
  if (running) {
    running.inbox.close();
    running = null;
  }

  // Dynamic import for the same reason as `ownSecretKeyBytes`'s nostr-tools
  // import: `./mlsTransport` itself imports real nostr-tools unconditionally
  // at module scope, so a static import here would pull that in merely by
  // importing this module -- breaking any caller (e.g. useChat.ts, imported
  // by every chat-adjacent test) that only needs markPeerActive/Inactive.
  const { openInbox } = await import("./mlsTransport");

  const session = await getSharedMlsSession(nsec);
  const ownPubkeyHex = await session.publicKeyHex();
  const groups = await session.getGroups();
  const peerPubkeyHexes = groups.flatMap((g) => g.memberPubkeys.filter((pk) => pk !== ownPubkeyHex));
  const relays = await resolveGlobalRelays(ownPubkeyHex, peerPubkeyHexes);

  const inbox = openInbox(session, ownPubkeyHex, await ownSecretKeyBytes(nsec), relays, {
    onMessage: (m: { sender: string; content: string; createdAt: number }) => {
      if (m.sender === ownPubkeyHex || m.sender === activePeerPubkeyHex) {
        return; // my own echoed message, or the conversation that's currently open
      }
      void npubFromHex(m.sender).then((peerNpub) =>
        recordIncomingMessage(ownNpub, m.sender, peerNpub, m.content, m.createdAt),
      );
    },
    onGroupJoined: () => {
      // openInbox already subscribes the newly-joined group's own message
      // feed internally (its own refresh()); nothing else to do here.
    },
    onError: (code: string) => {
      console.debug("[mls] global inbox error", code);
    },
  });

  running = { nsec, ownNpub, inbox };
}

async function ownSecretKeyBytes(nsec: string): Promise<Uint8Array> {
  const { nip19 } = await import("nostr-tools");
  const decoded = nip19.decode(nsec);
  if (decoded.type !== "nsec") {
    throw new Error("not an nsec");
  }
  return decoded.data as Uint8Array;
}

/** Stop the global inbox (e.g. on logout). */
export function stopGlobalMlsInbox(): void {
  running?.inbox.close();
  running = null;
  activePeerPubkeyHex = null;
}
