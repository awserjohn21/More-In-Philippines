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
import { getCachedDeviceId, getCachedMlsSnapshot, putCachedDeviceId, putCachedMlsSnapshot } from "./mlsStateCache";
import { ChatElsewhereError, chatMayRunHere } from "../Chat/chatOwnership";
import type { ChatSigner } from "./chatSigner";

const log = (...args: unknown[]) => console.debug("[mls]", ...args);

interface SharedEngine {
  pubkeyHex: string;
  sessionPromise: Promise<MlsSession>;
  keyPackagePublishPromise: Promise<void> | null;
  /** When the last successful key-package publish landed (ms). Drives the
   * staleness-refresh below. Null until the first publish succeeds. */
  lastKeyPackagePublishAtMs: number | null;
  /** Groups restored from the previous page session's snapshot — see where it
   * is filled in `getSharedMlsSession`. Undefined until the engine is built. */
  preSessionGroupIds?: Set<string>;
  /** Tail of this engine's snapshot writes, which run strictly one after another
   * (see `withPersistence`). Awaited by `drainMlsPersistence` before logout clears
   * the store, so no write in flight can recreate it afterwards. */
  persistChain: Promise<void>;
  /** Chat moved to another tab: no new change to the keys may start in this one. */
  released: boolean;
  /** Another tab took chat by force and may already have loaded the keys: save nothing more. */
  abandoned: boolean;
  /** Key-changing calls still running; a hand-over waits for them before releasing. */
  inflight: number;
  idleWaiters: (() => void)[];
}

let shared: SharedEngine | null = null;
/** This install's device id for the logged-in account; kept past an engine release so a logout
 * can still retire this device's mailbox key. */
let ownDeviceId: string | null = null;

/** This device's id among the account's devices, once the engine has started. */
export function getOwnDeviceId(): string | null {
  return ownDeviceId;
}

/** 32 random bytes as hex: MIP-00 requires exactly that of a mailbox key's `d` tag. */
function newDeviceId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Republish the key package once the cached one is older than this. Must stay
 * comfortably under `STALE_KEY_PACKAGE_MAX_AGE_S` (180s) in `mlsChatSocket.ts`,
 * which is the age past which a *peer* rejects a fetched key package as stale.
 * Without this refresh, a tab open longer than 3 minutes has only a stale key
 * package on the relays, so anyone trying to open a line to it rejects that
 * package forever and the handshake deadlocks until a reload. `MlsChatSocket`
 * runs a heartbeat on this same interval for as long as any conversation stays
 * open (not just when a *new* one is opened), so an idle-but-open tab still
 * republishes before going stale — see the `heartbeatTimer` set up in
 * `MlsChatSocket.setup()`.
 */
export const KEY_PACKAGE_REFRESH_MS = 90_000;

/**
 * When our own key package last successfully reached the relays, for the chat
 * diagnostics panel. Null means no publish has succeeded yet this session —
 * which is worth showing, because peers cannot open a line to us until one has.
 * An age that stops advancing past KEY_PACKAGE_REFRESH_MS is the visible
 * symptom of a heartbeat that is silently failing to republish.
 */
export function getKeyPackagePublishedAt(): number | null {
  return shared?.lastKeyPackagePublishAtMs ?? null;
}

/**
 * The bech32 npub for a pubkey, without touching the MLS/wasm engine.
 * Dynamically imports `nostr-tools` (rather than a top-level import) so
 * merely importing this module — e.g. just for `resetSharedMlsEngine` on
 * logout — never pulls in `nostr-tools`' real ESM dependency chain, which
 * breaks under Jest's default CJS transform (see `mlsChatSocket.test.ts`,
 * which mocks the whole module for the same reason).
 */
async function npubFromPubkey(pubkeyHex: string): Promise<string> {
  const { nip19 } = await import("nostr-tools");
  return nip19.npubEncode(pubkeyHex);
}

/**
 * Logout, before this device's chat keys are cleared: asks the relays to drop its mailbox key,
 * so rooms built later stop inviting a device that can never read them. Returns once the device
 * id is read, since the caller clears it next; the publish carries on in the background and
 * never fails or delays logout.
 */
export async function retireThisDevice(npub: string, signer: ChatSigner): Promise<void> {
  // An extension would show a permission pop-up for this (nos2x approves each kind of note
  // separately) just as the person logs out. Skipping it only leaves an unused member in rooms
  // built in the next 7 days.
  if (signer.kind === "nip-07") return;
  let deviceId: string | null = null;
  try {
    deviceId = await getCachedDeviceId(npub);
  } catch {
    // Unreadable store: nothing was published from it that we can name.
  }
  if (!deviceId) return;
  const retiring = async () => {
    const { resolveMlsRelays, retireDeviceKeyPackage } = await import("./mlsTransport");
    const { fetchDmRelays, DEFAULT_RELAYS } = await import("./NostrUtilsGlobal");
    const relays = await resolveMlsRelays([signer.pubkeyHex], { fetchDmRelays, defaultRelays: DEFAULT_RELAYS });
    await retireDeviceKeyPackage(signer, deviceId, relays);
  };
  void retiring().catch((e) => console.warn("[mls] could not retire this device's mailbox key", e));
}

/**
 * Wraps a session so every state-changing call (create a key package, create/join
 * a group, send/receive a message) persists the engine's full state right after —
 * AD-65 M2 phase 5. Unconditional (not debounced/batched): correctness — surviving
 * a reload with the latest state — matters far more here than the write cost of
 * one more IndexedDB put per message.
 *
 * Writes are serialized on `entry.persistChain`. Each one exports when its turn
 * comes, so it always captures state at least as new as the write before it;
 * concurrent fire-and-forget writes could otherwise land out of order and leave
 * an OLDER snapshot as the stored one.
 */
function withPersistence(session: MlsSession, npub: string, entry: SharedEngine): MlsSession {
  const persist = (reason: string): Promise<void> => {
    entry.persistChain = entry.persistChain.then(async () => {
      if (entry.abandoned) {
        log(`snapshot NOT persisted (${reason}): another tab owns chat now`);
        return;
      }
      try {
        const hex = await session.exportSnapshot();
        await putCachedMlsSnapshot(npub, hex);
        log(`snapshot persisted (${reason}), ${hex.length} hex chars`);
      } catch (e) {
        console.warn(`[mls] snapshot persist FAILED (${reason}):`, e);
      }
    });
    return entry.persistChain;
  };
  // Refused at the start, never midway: a change that began before a hand-over still gets
  // saved, because the tab taking over loads exactly what this one saved.
  const guarded = async <T>(reason: string, run: () => Promise<T>, waitForSave: boolean): Promise<T> => {
    if (entry.released) {
      throw new ChatElsewhereError();
    }
    entry.inflight += 1;
    try {
      const result = await run();
      const saved = persist(reason);
      if (waitForSave) await saved;
      return result;
    } finally {
      entry.inflight -= 1;
      if (entry.inflight === 0) entry.idleWaiters.splice(0).forEach((resolve) => resolve());
    }
  };
  return {
    ...session,
    // Saved before returning, unlike the others: the caller publishes this package next. If
    // the page reloads before the private key behind it is saved, a peer can still fetch the
    // package (fresh for 180s) and build a group this engine can never join.
    createUnsignedKeyPackage: (relays) =>
      guarded("createUnsignedKeyPackage", () => session.createUnsignedKeyPackage(relays), true),
    createGroupWithMembers: (keyPackageEventJsons, relays, kind) =>
      guarded("createGroupWithMembers", () => session.createGroupWithMembers(keyPackageEventJsons, relays, kind), false),
    createGroup: (peerKeyPackageEventJson, relays, kind) =>
      guarded("createGroup", () => session.createGroup(peerKeyPackageEventJson, relays, kind), false),
    joinGroup: (welcomeRumorJson, wrapperEventIdHex) =>
      guarded("joinGroup", () => session.joinGroup(welcomeRumorJson, wrapperEventIdHex), false),
    addMembers: (mlsGroupId, keyPackageEventJsons) =>
      guarded("addMembers", () => session.addMembers(mlsGroupId, keyPackageEventJsons), false),
    mergePendingCommit: (mlsGroupId) => guarded("mergePendingCommit", () => session.mergePendingCommit(mlsGroupId), false),
    createMessage: (mlsGroupId, text, tagsJson, sentAtSecs) =>
      guarded("createMessage", () => session.createMessage(mlsGroupId, text, tagsJson, sentAtSecs), false),
    processMessage: (messageEventJson) => guarded("processMessage", () => session.processMessage(messageEventJson), false),
  };
}

/**
 * Get (or create) this session's shared MLS engine. Concurrent callers for
 * the same account all await the same in-flight creation — the wasm is only
 * instantiated once. If creation fails, the failure is not cached: the next
 * call starts a fresh attempt (mirrors `MlsChatSocket.setup()`'s own
 * "no permanent give-up" retry philosophy).
 *
 * On first creation, restores from this npub's cached snapshot if one
 * exists (AD-65 M2 phase 5) — a page reload no longer starts the MLS engine
 * empty. Every mutating call on the returned session re-saves the snapshot.
 */
export async function getSharedMlsSession(signer: ChatSigner): Promise<MlsSession> {
  const { pubkeyHex } = signer;
  if (!chatMayRunHere()) {
    throw new ChatElsewhereError();
  }
  if (shared && shared.pubkeyHex !== pubkeyHex) {
    // Different identity (e.g. re-login as someone else) — start fresh.
    log("getSharedMlsSession: different account than cached engine, dropping it");
    shared = null;
  }
  if (shared) {
    log("getSharedMlsSession: reusing already-shared engine");
  }
  if (!shared) {
    const entry: SharedEngine = {
      pubkeyHex,
      sessionPromise: undefined as unknown as Promise<MlsSession>,
      keyPackagePublishPromise: null,
      lastKeyPackagePublishAtMs: null,
      persistChain: Promise.resolve(),
      released: false,
      abandoned: false,
      inflight: 0,
      idleWaiters: [],
    };
    entry.sessionPromise = (async () => {
      const npub = await npubFromPubkey(pubkeyHex);
      const cachedSnapshot = await getCachedMlsSnapshot(npub);
      log(
        cachedSnapshot
          ? `getSharedMlsSession: restoring from cached snapshot (${cachedSnapshot.length} hex chars) for ${npub.slice(0, 12)}…`
          : `getSharedMlsSession: no cached snapshot, starting fresh engine for ${npub.slice(0, 12)}…`,
      );
      let deviceId = await getCachedDeviceId(npub);
      if (!deviceId) {
        deviceId = newDeviceId();
        await putCachedDeviceId(npub, deviceId);
      }
      ownDeviceId = deviceId;
      const session = await createEngine(pubkeyHex, cachedSnapshot ?? undefined, deviceId);
      log("getSharedMlsSession: engine created");
      // Every group present the instant the engine is built came out of the
      // restored snapshot, i.e. from a PREVIOUS page session -- nothing in this
      // one has had a chance to create or join anything yet. That makes this
      // the exact, clock-free boundary between "a group of ours" and "a ghost
      // whose invite the relays will replay to us"; see the guards in
      // `mlsChatSocket.acceptWelcomeIfMine`. Captured here rather than per
      // line, because a line that opens later would wrongly sweep up groups
      // this session had legitimately joined in the meantime.
      try {
        entry.preSessionGroupIds = new Set((await session.getGroups()).map((g) => g.mlsGroupId));
        log(`getSharedMlsSession: ${entry.preSessionGroupIds.size} group(s) restored from a previous session`);
      } catch (e) {
        log("getSharedMlsSession: could not record pre-session groups:", e);
      }
      return withPersistence(session, npub, entry);
    })().catch((e) => {
      log("getSharedMlsSession: engine creation FAILED:", e);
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
 * Group ids that came out of a previous page session's restored snapshot, so a
 * welcome naming one is a replay the relays held onto rather than an invite
 * meant for now. Empty before the engine finishes building, and empty when
 * nothing was restored — both of which correctly mean "treat nothing as a
 * ghost on this basis alone".
 */
export function getPreSessionGroupIds(): ReadonlySet<string> {
  return shared?.preSessionGroupIds ?? new Set<string>();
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
export async function ensureOwnKeyPackagePublished(signer: ChatSigner, relays: string[]): Promise<boolean> {
  let session: MlsSession;
  try {
    session = await getSharedMlsSession(signer);
  } catch (e) {
    // Heartbeats call this fire-and-forget; in a tab that no longer owns chat it must
    // report a failed publish rather than leave an unhandled rejection behind.
    if (e instanceof ChatElsewhereError) return false;
    throw e;
  }
  const entry = shared;
  if (!entry) {
    log("ensureOwnKeyPackagePublished: no shared engine entry, skipping");
    return false;
  }
  // Force a republish when the cached key package has gone stale, so a peer who
  // opens a line to us later still finds a fresh (<180s) package instead of
  // rejecting our old one forever — see KEY_PACKAGE_REFRESH_MS. The memoized
  // promise otherwise persists for the whole page life.
  // >= (not >): MlsChatSocket's heartbeat calls this on exactly this interval,
  // so a strict `>` would miss the exact-boundary tick and only actually
  // refresh every other heartbeat -- doubling the effective refresh period and
  // eating into the margin against STALE_KEY_PACKAGE_MAX_AGE_S.
  if (
    entry.keyPackagePublishPromise &&
    entry.lastKeyPackagePublishAtMs !== null &&
    Date.now() - entry.lastKeyPackagePublishAtMs >= KEY_PACKAGE_REFRESH_MS
  ) {
    const ageMs = Date.now() - entry.lastKeyPackagePublishAtMs;
    log(`ensureOwnKeyPackagePublished: cached publish is stale (${Math.round(ageMs / 1000)}s old), forcing republish`);
    entry.keyPackagePublishPromise = null;
  }
  if (!entry.keyPackagePublishPromise) {
    log("ensureOwnKeyPackagePublished: publishing key package to", relays);
    // Dynamic import for the same reason as `npubFromPubkey`'s nostr-tools
    // import: `./mlsTransport` itself imports real nostr-tools unconditionally
    // at module scope, so a static import here would pull that in merely by
    // importing this module — breaking any caller (e.g. a logout handler)
    // that only needs `resetSharedMlsEngine`/`getSharedMlsSession`.
    const { publishKeyPackage } = await import("./mlsTransport");
    const publishPromise = publishKeyPackage(session, signer, relays).then((accepted) => {
      if (!accepted) {
        if (shared === entry) {
          entry.keyPackagePublishPromise = null; // allow a later retry
        }
        log("ensureOwnKeyPackagePublished: rejected by all relays");
        throw new Error("key package rejected by all relays");
      }
      log("ensureOwnKeyPackagePublished: accepted");
      if (shared === entry) {
        entry.lastKeyPackagePublishAtMs = Date.now();
      }
    });
    entry.keyPackagePublishPromise = publishPromise;
    // A publish that THROWS (rather than resolving false -- e.g. createKeyPackage
    // failing) must not stay memoized either. Before any publish has succeeded,
    // `lastKeyPackagePublishAtMs` is null, so the staleness reset above never fires
    // and every later call -- presence, every chat socket, every room line -- would
    // await this same rejection until a reload. Cleared only if it's still the
    // current attempt, so a newer one is never thrown away.
    publishPromise.catch(() => {
      if (shared === entry && entry.keyPackagePublishPromise === publishPromise) {
        entry.keyPackagePublishPromise = null;
      }
    });
  } else {
    log("ensureOwnKeyPackagePublished: cached publish still fresh, skipping");
  }
  try {
    await entry.keyPackagePublishPromise;
    return true;
  } catch (e) {
    // console.warn (not just the console.debug `log` above) so a heartbeat
    // that's been silently failing -- the exact symptom behind a report of
    // "chat stopped working after ~20-30min idle" -- actually reaches
    // clientLogBuffer.ts's ring buffer and is attachable to a support ticket.
    console.warn("[mls] ensureOwnKeyPackagePublished: failed:", e);
    return false;
  }
}

/**
 * Waits for every snapshot write already queued for the shared engine. Logout calls
 * this before clearing the store, so a write still in flight can't recreate it.
 */
export async function drainMlsPersistence(): Promise<void> {
  await shared?.persistChain;
}

/**
 * Drop the shared engine (e.g. on logout) so the next login starts clean.
 * Also drops the shared relay inbox (mlsInboxShared.ts) — it's keyed to this
 * same identity and would otherwise keep listening for the just-logged-out
 * user. Dynamically imported for the same reason as `npubFromPubkey`'s
 * nostr-tools import above: mlsInboxShared imports mlsTransport, which pulls
 * in real nostr-tools at module scope — a static import here would drag that
 * into every caller of this function, including logout-only callers that
 * otherwise never touch relay code.
 */
export function resetSharedMlsEngine(): void {
  shared = null;
  ownDeviceId = null;
  void import("./mlsInboxShared").then(({ resetSharedInbox }) => resetSharedInbox());
}

/**
 * Chat is moving to another tab. Refuses any new change to the keys at once, waits for the
 * changes already running and their saves, then drops the engine and its inbox, so the tab
 * taking over loads exactly what this one last saved.
 *
 * `abandon`: another tab already took the lock and may have loaded the keys, so nothing more
 * is saved here and nothing is waited for; a late save would overwrite the new owner's keys.
 */
export async function releaseSharedMlsEngine({ abandon = false }: { abandon?: boolean } = {}): Promise<void> {
  const entry = shared;
  if (entry) {
    entry.released = true;
    if (abandon) {
      entry.abandoned = true;
    } else {
      if (entry.inflight > 0) {
        await new Promise<void>((resolve) => entry.idleWaiters.push(resolve));
      }
      let tail: Promise<void>;
      do {
        tail = entry.persistChain;
        await tail;
      } while (tail !== entry.persistChain);
    }
    if (shared === entry) shared = null;
  }
  const { resetSharedInbox } = await import("./mlsInboxShared");
  resetSharedInbox();
}
