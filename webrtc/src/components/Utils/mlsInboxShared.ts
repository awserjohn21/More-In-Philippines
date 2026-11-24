import { nip19 } from "nostr-tools";
import { OFFLINE_WELCOME_MAX_AGE_S, openInbox, type Inbox, type UnwrapCache } from "./mlsTransport";
import { getCachedUnwrap, pruneCachedUnwraps, putCachedUnwrap } from "./mlsStateCache";
import { CHAT_OFFLINE_DELIVERY } from "../../config/api";
import type { MlsSession } from "./mlsEngine";
import type { ChatSigner, SignerRefusedError } from "./chatSigner";

/**
 * mlsInboxShared — one real relay inbox per logged-in user, shared across every
 * open MLS conversation (1:1 DM socket or pairwise room-chat line).
 *
 * `openInbox` (mlsTransport.ts) has no concept of "which conversation" a message
 * belongs to — before this module existed, `MlsChatSocket` called it once per
 * socket, which was harmless while only one conversation was ever open at a
 * time (the existing 1:1 DM feature). Pairwise room-chat fan-out opens several
 * conversations concurrently for one person, and with N independent inboxes
 * each re-subscribing to and re-decrypting EVERY group's messages, that causes
 * cross-talk (a message meant for one line reaching another) and duplicate
 * decrypt attempts (the same relay event processed N times, which fails on
 * mdk-core's forward-secret ratchet the second time). This module fixes both
 * by calling `openInbox` exactly once per user and routing each incoming
 * message to the one listener registered for its actual group.
 */

const log = (...args: unknown[]) => console.debug("[room-chat]", ...args);

const short = (hex: string) => (hex.length > 10 ? `${hex.slice(0, 8)}…` : hex);

export interface GroupListenerHandlers {
  onMessage?: (msg: { id: string; sender: string; content: string; tags?: string[][]; createdAt: number }) => void;
  onError?: (code: string) => void;
}

/**
 * Gets a decrypted message whose group has no open conversation listening -- a 1:1
 * thread the user doesn't have open right now. Without one, such a message was
 * decrypted and then simply dropped, so nothing (badge, conversation list, preview)
 * learned it had arrived until the user happened to open that exact thread.
 */
export type UnroutedMessageHandler = (
  msg: { id: string; sender: string; content: string; tags?: string[][]; createdAt: number },
  mlsGroupId: string,
) => void;

export interface WelcomeListenerHandlers {
  /** `welcomeCreatedAt` is forwarded verbatim from the transport — see the
   * matching field on mlsTransport.ts's `InboxHandlers`. */
  onGroupJoined?: (info: { mlsGroupId: string; welcomeCreatedAt?: number; welcomeFrom?: string }) => void;
  /** See the matching field on mlsTransport.ts's `InboxHandlers`. */
  onInvitationForOtherDevice?: (info: { from: string; createdAt?: number }) => void;
  onError?: (code: string) => void;
  /** The extension refused or ignored a request while opening an invitation. */
  onSignerRefused?: (err: SignerRefusedError) => void;
}

export interface SharedInbox {
  /** Register interest in one group's decrypted messages. Returns an unregister fn. */
  registerGroupListener(mlsGroupId: string, handlers: GroupListenerHandlers): () => void;
  /** Register interest in "a new group was joined via welcome". Every registered
   * listener is notified for every welcome — since the underlying join only
   * ever runs once regardless of listener count, callers must check group
   * membership themselves (mirroring `candidateGroupsWithPeer`) to decide
   * whether a given welcome is actually theirs. Returns an unregister fn. */
  registerWelcomeListener(handlers: WelcomeListenerHandlers): () => void;
  /** Register for messages no conversation is listening to (see
   * {@link UnroutedMessageHandler}). Returns an unregister fn. */
  registerUnroutedListener(handler: UnroutedMessageHandler): () => void;
  /** Re-scan the engine's groups and (re)build the nostrGroupId→mlsGroupId map
   * used for message routing. Call after creating/joining a group. */
  refresh(): Promise<void>;
  /** Re-open invitations the extension refused or ignored ("Try again"). */
  retryRefused(): void;
}

interface SharedInboxEntry {
  inbox: Inbox;
  session: MlsSession;
  groupListeners: Map<string, GroupListenerHandlers>;
  welcomeListeners: Set<WelcomeListenerHandlers>;
  unroutedListeners: Set<UnroutedMessageHandler>;
  nostrToMls: Map<string, string>;
  refCount: number;
}

let entry: SharedInboxEntry | null = null;
let entryOwnPubkeyHex: string | null = null;

async function buildGroupMap(session: MlsSession): Promise<Map<string, string>> {
  const groups = await session.getGroups();
  const map = new Map<string, string>();
  for (const g of groups) map.set(g.nostrGroupId, g.mlsGroupId);
  return map;
}

/**
 * Opened invitations, kept in this account's chat store so logout wipes them with the keys.
 * A pubkey that can't name the store just turns the memory off; the inbox works without it.
 */
function unwrapCacheFor(ownPubkeyHex: string): UnwrapCache {
  let npub: string | null = null;
  try {
    npub = nip19.npubEncode(ownPubkeyHex);
  } catch {
    log("opened-invitation memory off: own pubkey isn't valid hex");
  }
  return {
    get: async (wrapId) => (npub ? getCachedUnwrap(npub, wrapId) : undefined),
    put: async (wrapId, wrapCreatedAt, rumor) => {
      if (npub) await putCachedUnwrap(npub, wrapId, wrapCreatedAt, rumor);
    },
    prune: async (sinceS) => {
      if (npub) await pruneCachedUnwraps(npub, sinceS);
    },
  };
}

function teardownIfUnused(target: SharedInboxEntry): void {
  if (target.refCount > 0) return;
  target.inbox.close();
  if (entry === target) {
    entry = null;
    entryOwnPubkeyHex = null;
  }
}

/**
 * Returns the shared inbox for `ownPubkeyHex`, creating it on first call for
 * this identity. Subsequent calls (one per conversation the user opens) reuse
 * the same underlying relay subscriptions.
 */
export function getSharedInbox(
  session: MlsSession,
  signer: ChatSigner,
  relays: string[],
): SharedInbox {
  const ownPubkeyHex = signer.pubkeyHex;
  if (!entry || entryOwnPubkeyHex !== ownPubkeyHex) {
    log(`shared inbox opened for own pubkey ${short(ownPubkeyHex)}`);
    const newEntry: SharedInboxEntry = {
      // Assigned just below — openInbox is constructed with handlers that
      // close over `newEntry`, so it must exist before the call.
      inbox: null as unknown as Inbox,
      session,
      groupListeners: new Map(),
      welcomeListeners: new Set(),
      unroutedListeners: new Set(),
      nostrToMls: new Map(),
      refCount: 0,
    };

    newEntry.inbox = openInbox(session, signer, relays, {
      onMessage: (m, nostrGroupId) => {
        void (async () => {
          let mlsGroupId = newEntry.nostrToMls.get(nostrGroupId);
          if (!mlsGroupId) {
            // The engine may have already joined/created this group while
            // `registerGroupListener`'s triggering `refresh()` is still
            // in flight (both are async and unawaited by markReady) — a
            // message decrypted by the wasm engine right after that join
            // can otherwise race the cached nostrToMls map and get dropped
            // even though a listener for it was already registered. Re-scan
            // once before giving up, since session.getGroups() is the real
            // source of truth and is cheap relative to losing a message.
            newEntry.nostrToMls = await buildGroupMap(newEntry.session);
            mlsGroupId = newEntry.nostrToMls.get(nostrGroupId);
          }
          log(`routing message: nostrGroupId=${short(nostrGroupId)} -> mlsGroupId=${mlsGroupId ? short(mlsGroupId) : "(unknown)"}`);
          if (!mlsGroupId) {
            log("message for unrecognized group dropped (no listener)");
            return;
          }
          const listener = newEntry.groupListeners.get(mlsGroupId);
          if (!listener) {
            if (newEntry.unroutedListeners.size > 0) {
              log(`message for group ${short(mlsGroupId)} has no open conversation; passing it to the background inbox`);
              newEntry.unroutedListeners.forEach((h) => h(m, mlsGroupId));
            } else {
              log(`message for unrecognized group ${short(mlsGroupId)} dropped (no listener)`);
            }
            return;
          }
          listener.onMessage?.(m);
        })();
      },
      onGroupJoined: (info) => {
        log(`line open: group ${short(info.mlsGroupId)} (via welcome)`);
        newEntry.welcomeListeners.forEach((l) => l.onGroupJoined?.(info));
      },
      onInvitationForOtherDevice: (info) => {
        newEntry.welcomeListeners.forEach((l) => l.onInvitationForOtherDevice?.(info));
      },
      onError: (code) => {
        // console.warn (not just the console.debug `log` helper above) so this
        // actually reaches clientLogBuffer.ts's ring buffer and is attachable
        // to a support ticket -- every chat log line otherwise uses
        // console.debug, which that buffer never captures at all.
        console.warn(`[mls] inbox error fanned out to ${newEntry.welcomeListeners.size} welcome + ${newEntry.groupListeners.size} group listener(s): ${code}`);
        newEntry.welcomeListeners.forEach((l) => l.onError?.(code));
        newEntry.groupListeners.forEach((l) => l.onError?.(code));
      },
      onSignerRefused: (err) => {
        console.warn(`[mls] the Nostr extension refused or ignored opening an invitation: ${err.reason}`);
        newEntry.welcomeListeners.forEach((l) => l.onSignerRefused?.(err));
      },
    }, undefined, {
      welcomeMaxAgeS: CHAT_OFFLINE_DELIVERY ? OFFLINE_WELCOME_MAX_AGE_S : undefined,
      unwrapCache: unwrapCacheFor(ownPubkeyHex),
    });

    entry = newEntry;
    entryOwnPubkeyHex = ownPubkeyHex;
  }

  const current = entry;

  return {
    registerGroupListener(mlsGroupId, handlers) {
      // One listener per group: a second registration replaces the first, which then
      // stops receiving. Never expected now that 1:1 and video-room groups are kept
      // apart (mlsGroupKind.ts) -- warned (not debug) so it reaches support-ticket logs.
      if (current.groupListeners.has(mlsGroupId)) {
        console.warn(`[mls] a second listener replaced the first for group ${short(mlsGroupId)}`);
      }
      current.groupListeners.set(mlsGroupId, handlers);
      current.refCount += 1;
      log(`listener registered for group ${short(mlsGroupId)}`);
      let unregistered = false;
      return () => {
        if (unregistered) return;
        unregistered = true;
        // Only remove our own listener: if another registration has since replaced it,
        // deleting by key would silence that one too.
        if (current.groupListeners.get(mlsGroupId) === handlers) {
          current.groupListeners.delete(mlsGroupId);
        }
        current.refCount -= 1;
        log(`listener unregistered for group ${short(mlsGroupId)}`);
        teardownIfUnused(current);
      };
    },
    registerWelcomeListener(handlers) {
      current.welcomeListeners.add(handlers);
      current.refCount += 1;
      let unregistered = false;
      return () => {
        if (unregistered) return;
        unregistered = true;
        current.welcomeListeners.delete(handlers);
        current.refCount -= 1;
        teardownIfUnused(current);
      };
    },
    registerUnroutedListener(handler) {
      current.unroutedListeners.add(handler);
      current.refCount += 1;
      let unregistered = false;
      return () => {
        if (unregistered) return;
        unregistered = true;
        current.unroutedListeners.delete(handler);
        current.refCount -= 1;
        teardownIfUnused(current);
      };
    },
    async refresh() {
      await current.inbox.refresh();
      current.nostrToMls = await buildGroupMap(current.session);
    },
    retryRefused() {
      current.inbox.retryRefused();
    },
  };
}

/** Test/logout helper — drops the shared inbox so a fresh one is built next call. */
export function resetSharedInbox(): void {
  entry?.inbox.close();
  entry = null;
  entryOwnPubkeyHex = null;
}
