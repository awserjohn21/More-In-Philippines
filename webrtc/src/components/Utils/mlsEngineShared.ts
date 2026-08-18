/**
 * A single shared MLS engine per logged-in user (AD-65 M2 phase 4), instead of
 * one throwaway engine per `MlsChatSocket` (one per conversation). `MDK` is
 * designed to hold many groups in one instance, so every open conversation
 * should reuse the same engine — this also means the user's key package only
 * needs publishing once per session, not once per conversation opened, which
 * is most of why stale key-package debris accumulates on relays so fast.
 *
 * Deliberately module-level (not a class/context): this app only ever has one
 * logged-in identity active at a time, and every `MlsChatSocket` instance
 * already imports plain functions from sibling `Utils/*` modules the same way.
 */
import { createEngine, type MlsSession } from "./mlsEngine";
import { getCachedMlsSnapshot, putCachedMlsSnapshot } from "./mlsStateCache";

interface SharedEngine {
  nsec: string;
  sessionPromise: Promise<MlsSession>;
  keyPackagePublishPromise: Promise<void> | null;
}

let shared: SharedEngine | null = null;

/**
 * Derive the bech32 npub from an nsec without touching the MLS/wasm engine.
 * Dynamically imports `nostr-tools` (rather than a top-level import) so
 * merely importing this module — e.g. just for `resetSharedMlsEngine` on
 * logout — never pulls in `nostr-tools`' real ESM dependency chain, which
 * breaks under Jest's default CJS transform (see `mlsChatSocket.test.ts`,
 * which mocks the whole module for the same reason).
 */
async function npubFromNsec(nsec: string): Promise<string> {
  const { nip19, getPublicKey } = await import("nostr-tools");
  const decoded = nip19.decode(nsec);
  if (decoded.type !== "nsec") {
    throw new Error("not an nsec");
  }
  return nip19.npubEncode(getPublicKey(decoded.data as Uint8Array));
}

/**
 * Wraps a session so every state-changing call (create/join a group, send/
 * receive a message) persists the engine's full state right after — AD-65
 * M2 phase 5. Unconditional (not debounced/batched): correctness — surviving
 * a reload with the latest state — matters far more here than the write cost
 * of one more IndexedDB put per message.
 */
function withPersistence(session: MlsSession, npub: string): MlsSession {
  const persist = () => {
    void session.exportSnapshot().then((hex) => putCachedMlsSnapshot(npub, hex));
  };
  return {
    ...session,
    async createGroup(peerKeyPackageEventJson, relays) {
      const result = await session.createGroup(peerKeyPackageEventJson, relays);
      persist();
      return result;
    },
    async joinGroup(welcomeRumorJson, wrapperEventIdHex) {
      const result = await session.joinGroup(welcomeRumorJson, wrapperEventIdHex);
      persist();
      return result;
    },
    async createMessage(mlsGroupId, text) {
      const result = await session.createMessage(mlsGroupId, text);
      persist();
      return result;
    },
    async processMessage(messageEventJson) {
      const result = await session.processMessage(messageEventJson);
      persist();
      return result;
    },
  };
}

/**
 * Get (or create) this session's shared MLS engine. Concurrent callers for
 * the same `nsec` all await the same in-flight creation — the wasm is only
 * instantiated once. If creation fails, the failure is not cached: the next
 * call starts a fresh attempt (mirrors `MlsChatSocket.setup()`'s own
 * "no permanent give-up" retry philosophy).
 *
 * On first creation, restores from this npub's cached snapshot if one
 * exists (AD-65 M2 phase 5) — a page reload no longer starts the MLS engine
 * empty. Every mutating call on the returned session re-saves the snapshot.
 */
export async function getSharedMlsSession(nsec: string): Promise<MlsSession> {
  if (shared && shared.nsec !== nsec) {
    // Different identity (e.g. re-login as someone else) — start fresh.
    shared = null;
  }
  if (!shared) {
    const entry: SharedEngine = {
      nsec,
      sessionPromise: undefined as unknown as Promise<MlsSession>,
      keyPackagePublishPromise: null,
    };
    entry.sessionPromise = (async () => {
      const npub = await npubFromNsec(nsec);
      const cachedSnapshot = await getCachedMlsSnapshot(npub);
      const session = await createEngine(nsec, cachedSnapshot ?? undefined);
      return withPersistence(session, npub);
    })().catch((e) => {
      if (shared === entry) {
        shared = null; // allow the next call to retry instead of caching the failure
      }
      throw e;
    });
    shared = entry;
  }
  return shared.sessionPromise;
}

/**
 * Publish this user's own key package at most once per shared engine
 * lifetime, no matter how many `MlsChatSocket`s call this (one per open
 * conversation). Concurrent/subsequent callers await the same publish rather
 * than each firing their own. Returns whether the (shared) publish was
 * ultimately accepted by at least one relay; a rejection is not cached, so a
 * later call (e.g. a newly opened conversation with different relays) can
 * retry it.
 */
export async function ensureOwnKeyPackagePublished(nsec: string, relays: string[]): Promise<boolean> {
  const session = await getSharedMlsSession(nsec);
  const entry = shared;
  if (!entry) {
    return false;
  }
  if (!entry.keyPackagePublishPromise) {
    // Dynamic import for the same reason as `npubFromNsec`'s nostr-tools
    // import: `./mlsTransport` itself imports real nostr-tools unconditionally
    // at module scope, so a static import here would pull that in merely by
    // importing this module — breaking any caller (e.g. a logout handler)
    // that only needs `resetSharedMlsEngine`/`getSharedMlsSession`.
    const { publishKeyPackage } = await import("./mlsTransport");
    entry.keyPackagePublishPromise = publishKeyPackage(session, relays).then((accepted) => {
      if (!accepted) {
        if (shared === entry) {
          entry.keyPackagePublishPromise = null; // allow a later retry
        }
        throw new Error("key package rejected by all relays");
      }
    });
  }
  try {
    await entry.keyPackagePublishPromise;
    return true;
  } catch {
    return false;
  }
}

/**
 * Drop the shared engine (e.g. on logout) so the next login starts clean.
 * Also drops the shared relay inbox (mlsInboxShared.ts) — it's keyed to this
 * same identity and would otherwise keep listening for the just-logged-out
 * user. Dynamically imported for the same reason as `npubFromNsec`'s
 * nostr-tools import above: mlsInboxShared imports mlsTransport, which pulls
 * in real nostr-tools at module scope — a static import here would drag that
 * into every caller of this function, including logout-only callers that
 * otherwise never touch relay code.
 */
export function resetSharedMlsEngine(): void {
  shared = null;
  void import("./mlsInboxShared").then(({ resetSharedInbox }) => resetSharedInbox());
}
