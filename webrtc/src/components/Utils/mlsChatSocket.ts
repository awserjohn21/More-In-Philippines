import { nip19, type SimplePool } from "nostr-tools";
import type { ChatMessage, ChatSocketHandlers } from "./chatSocket";
import { convertToHex, fetchDmRelays, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "./AuthContext";
import type { MlsSession } from "./mlsEngine";
import { getSharedMlsSession, ensureOwnKeyPackagePublished } from "./mlsEngineShared";
import { getSharedInbox, type SharedInbox } from "./mlsInboxShared";
import { rankRelays } from "./relayScoring";
import {
  fetchPeerKeyPackage,
  sendWelcome,
  sendGroupMessage,
  defaultPool,
} from "./mlsTransport";

/**
 * Marmot/MLS chat transport (AD-65 / M5). Implements the same
 * constructor/handlers contract as {@link ChatSocket} / {@link NostrDmSocket} so
 * `useChat` can select it via `CHAT_TRANSPORT="mls"` with no UI change.
 *
 * Unlike the WebSocket/NIP-17 transports it must first run an MLS **group
 * handshake**: both peers publish key packages, the deterministic initiator (the
 * lexicographically-smaller hex pubkey) creates a 1:1 group and gift-wraps a
 * welcome, and the other side joins via its inbox. `onOpen` fires once the group
 * exists; sends before then are queued and flushed on ready.
 *
 * MLS crypto is in the wasm `mlsEngine`; relay I/O + NIP-59 gift-wrap is
 * `mlsTransport`. State is session-only (M2 deferred) so the handshake re-runs
 * each session and needs both parties to connect. Connection-state polling /
 * `onReconnected` parity is left to M6. NIP-07 signers are unsupported (MLS needs
 * raw nsec bytes), matching the NIP-17 transport.
 */

const KEY_PACKAGE_RETRY_MS = 3_000;
/**
 * If the handshake hasn't completed by this point, fire onError once so the
 * caller has *something* observable — but keep retrying after it (transient
 * relay/propagation delays can still resolve later; there is no hard give-up).
 */
const HANDSHAKE_TIMEOUT_MS = 60_000;
/**
 * MLS state is session-only (no persistence, M2 deferred), and mdk-core mints a
 * fresh random `d` tag on every key-package publish (NIP-33 addressable, so it
 * never replaces the previous one — old key packages stay fetchable forever).
 * A key package older than this is almost certainly a leftover from an earlier
 * page load whose in-memory store no longer exists, not the peer's current
 * session — treat it as "not found yet" rather than joining against dead
 * key material. Generous enough for a peer who opened slightly before us.
 */
const STALE_KEY_PACKAGE_MAX_AGE_S = 180;
/**
 * How many relays to keep after ranking. Every publish/subscribe fan-out then
 * runs against the few fastest reachable relays instead of the full unranked
 * union (which could be ~12, including slow or dead ones), so no single slow
 * relay pins the whole handshake.
 */
const MLS_RELAY_COUNT = 4;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const log = (...args: unknown[]) => console.debug("[mls]", ...args);

export class MlsChatSocket {
  private handlers: ChatSocketHandlers;
  private peerPubkeyHex: string | null;
  private ownSk: Uint8Array | null = null;
  private ownPubkeyHex: string | null = null;
  private session: MlsSession | null = null;
  private sharedInbox: SharedInbox | null = null;
  private unregisterWelcome: (() => void) | null = null;
  private unregisterGroup: (() => void) | null = null;
  private relays: string[] = [];
  private groupId: string | null = null;
  private opened = false;
  private closed = false;
  private pending: string[] = [];
  /** When false (room-chat lines), never resume a prior conversation with
   * this peer and never replay its history — every join starts a genuinely
   * fresh, empty conversation. Defaults to true (the 1:1 DM chat's existing,
   * intended behavior: resume across reloads). */
  private resumeExisting: boolean;

  constructor(peerNpub: string, handlers: ChatSocketHandlers, options: { resumeExisting?: boolean } = {}) {
    this.handlers = handlers;
    this.resumeExisting = options.resumeExisting ?? true;
    this.peerPubkeyHex = convertToHex(peerNpub);
    log("constructing socket; peerNpub set:", !!peerNpub, "peerPubkeyHex resolved:", !!this.peerPubkeyHex);

    const accountInfo = getNamespacedAccountInfo();
    if (accountInfo.signerType === "nip-07") {
      log("aborted: NIP-07 signer unsupported");
      this.handlers.onError?.("NIP07_UNSUPPORTED");
      return;
    }
    if (!accountInfo.nsec || !this.peerPubkeyHex) {
      log("aborted: missing nsec or peer pubkey (nsec present:", !!accountInfo.nsec, ", peerPubkeyHex:", !!this.peerPubkeyHex, ")");
      this.handlers.onError?.("INVALID_PEER_NPUB");
      return;
    }
    try {
      const decoded = nip19.decode(accountInfo.nsec as string);
      if (decoded.type !== "nsec") {
        throw new Error("not nsec");
      }
      this.ownSk = decoded.data as Uint8Array;
    } catch {
      log("aborted: nsec decode failed");
      this.handlers.onError?.("INVALID_NSEC");
      return;
    }

    log("constructor OK, starting setup()");
    void this.setup(accountInfo.nsec as string);
  }

  /**
   * Runs setup as independently-retried phases: get the shared engine,
   * resolve relays, ensure the key package is published, open the inbox.
   * Each phase retries only itself on failure (every `KEY_PACKAGE_RETRY_MS`,
   * while the socket is open) — matching the "no permanent give-up" treatment
   * used everywhere else in this file — but a later phase's failure NEVER
   * re-runs an already-succeeded earlier one. In particular, `this.session`
   * (the engine) is fetched **at most once** per socket: if it were
   * re-fetched after a key package had already been published, that
   * publish's private key material would be silently orphaned relative to
   * this socket's reference, and the peer would fail to join with "no
   * matching key package" even though a fresh-looking package is on the
   * relays — the same class of bug the staleness filter guards against, via
   * a different path. The engine itself is shared across every open
   * conversation's socket (AD-65 M2 phase 4), so most sockets after the first
   * just borrow an already-created one instead of loading the wasm again.
   */
  private async setup(nsec: string): Promise<void> {
    while (!this.session && !this.closed) {
      try {
        log("getting shared engine (loading wasm on first call)…");
        this.session = await getSharedMlsSession(nsec);
        this.ownPubkeyHex = await this.session.publicKeyHex();
        log("engine ready, own pubkey", this.ownPubkeyHex);
      } catch (e) {
        log("engine creation failed, retrying:", e);
        if (!this.closed) {
          this.handlers.onError?.("MLS_SETUP_FAILED");
        }
        await delay(KEY_PACKAGE_RETRY_MS);
      }
    }
    if (this.closed || !this.peerPubkeyHex || !this.session) {
      return;
    }
    const session = this.session;
    const ownPubkeyHex = this.ownPubkeyHex as string;

    while (this.relays.length === 0 && !this.closed) {
      try {
        this.relays = await this.resolveRelays();
        log("relays resolved", this.relays);
      } catch (e) {
        log("relay resolution failed, retrying:", e);
        if (!this.closed) {
          this.handlers.onError?.("MLS_SETUP_FAILED");
        }
        await delay(KEY_PACKAGE_RETRY_MS);
      }
    }
    if (this.closed) {
      return;
    }

    await this.publishOwnKeyPackage(nsec);
    if (this.closed) {
      return;
    }

    this.sharedInbox = getSharedInbox(session, ownPubkeyHex, this.ownSk as Uint8Array, this.relays);
    // Every welcome this user's shared inbox sees is broadcast to every open
    // socket's welcome listener (the underlying join only ever runs once,
    // regardless of listener count — see mlsInboxShared.ts) — so this checks
    // group membership before accepting a welcome as its own, same as the
    // restored-snapshot check below.
    this.unregisterWelcome = this.sharedInbox.registerWelcomeListener({
      onGroupJoined: (g) => {
        void this.acceptWelcomeIfMine(session, ownPubkeyHex, g.mlsGroupId);
      },
      onError: (code) => {
        log("inbox error", code);
        this.handlers.onError?.(code);
      },
    });

    // A group with this peer may already exist in a restored snapshot (AD-65
    // M2) -- e.g. this exact chat, from before a reload. `this.groupId` is
    // per-socket-instance and starts null every time regardless, so without
    // this check `establishGroup()` would fetch-and-create a brand new
    // (redundant) group instead of recognizing the one it already has, and
    // this socket would never call `onOpen` even though the inbox's own
    // `refresh()` is already decrypting this group's incoming messages fine.
    //
    // Skipped entirely when `resumeExisting` is false (room-chat lines): a
    // room line must always start a genuinely fresh conversation, never pick
    // back up whatever this pair last had — `establishGroup()` below will
    // unconditionally create/join a brand new group instead.
    if (this.resumeExisting) {
      const existingGroupId = await this.findExistingGroupWithPeer(session, ownPubkeyHex);
      if (existingGroupId) {
        log("found existing group with this peer from restored session", existingGroupId);
        this.markReady(existingGroupId);
      }
    }

    void this.establishGroup();
  }

  /**
   * Every group this app creates is a 1:1 direct message with both parties
   * passed as admins (see `MlsEngine::create_group`), so a group's admin set
   * being exactly `{own, peer}` reliably identifies "the group with this
   * peer" -- there is no dedicated membership field to check instead.
   */
  private async findExistingGroupWithPeer(session: MlsSession, ownPubkeyHex: string): Promise<string | null> {
    const groups = await session.getGroups();
    const match = groups.find((g) => {
      const members = new Set(g.memberPubkeys);
      return members.size === 2 && members.has(ownPubkeyHex) && members.has(this.peerPubkeyHex as string);
    });
    return match?.mlsGroupId ?? null;
  }

  /**
   * Checks a SPECIFIC group id's membership, rather than searching every
   * group for "any" match like `findExistingGroupWithPeer` does. That
   * distinction matters once a peer can have more than one past group (which
   * is exactly what room-chat's "always start fresh" behavior produces on
   * repeat joins) — a member-set search would find whichever one happens to
   * come first and could wrongly reject (or wrongly accept) a genuinely new
   * welcome because an unrelated OLD group with the identical two members
   * still exists.
   */
  private async groupMatchesPeer(session: MlsSession, ownPubkeyHex: string, mlsGroupId: string): Promise<boolean> {
    const groups = await session.getGroups();
    const group = groups.find((g) => g.mlsGroupId === mlsGroupId);
    if (!group) {
      return false;
    }
    const members = new Set(group.memberPubkeys);
    return members.size === 2 && members.has(ownPubkeyHex) && members.has(this.peerPubkeyHex as string);
  }

  /**
   * Called for every welcome the shared inbox sees, not just ones addressed to
   * this socket's peer (see the comment where the welcome listener is
   * registered in `setup`). Confirms `mlsGroupId`'s membership is actually
   * `{own, this peer}` before accepting it — otherwise every open room-chat
   * line would react to every other line's welcome.
   *
   * A welcome for a DIFFERENT group id than the one we already resolved is
   * not a duplicate — it means the peer restarted their session (e.g. a page
   * reload) and created a brand-new group, since room lines never resume a
   * prior conversation (see `resumeExisting`). Dropping it here would leave
   * this socket listening on a group the peer has abandoned, forever unaware
   * a fresh one exists — messages the peer sends afterward would be accepted
   * by relays but never reach us. So a same-peer welcome for a new group id
   * always wins over whatever group we were previously on.
   */
  private async acceptWelcomeIfMine(session: MlsSession, ownPubkeyHex: string, mlsGroupId: string): Promise<void> {
    if (this.closed || this.groupId === mlsGroupId) {
      return; // closed, or already on this exact group
    }
    const isMine = await this.groupMatchesPeer(session, ownPubkeyHex, mlsGroupId);
    if (!isMine) {
      return; // this welcome belongs to a different open line
    }
    log(this.groupId ? "peer restarted — switching to new group via welcome" : "joined group via welcome", mlsGroupId);
    this.markReady(mlsGroupId);
  }

  /**
   * Ensure this user's own key package has been published, retrying
   * indefinitely (every `KEY_PACKAGE_RETRY_MS`, while the socket is open)
   * until it's actually accepted by a relay. The publish itself is shared
   * across every open conversation's `MlsChatSocket` (AD-65 M2 phase 4) — at
   * most one publish per session, not one per conversation — so a later
   * socket's call here typically resolves instantly against an
   * already-accepted publish instead of firing a new one.
   */
  private async publishOwnKeyPackage(nsec: string): Promise<void> {
    for (let attempt = 1; !this.closed; attempt++) {
      try {
        const accepted = await ensureOwnKeyPackagePublished(nsec, this.relays);
        log(`own key package publish attempt ${attempt}:`, accepted ? "accepted" : "rejected by all relays, retrying");
        if (accepted) {
          return;
        }
      } catch (e) {
        log(`own key package publish attempt ${attempt} threw, retrying:`, e);
        if (!this.closed) {
          this.handlers.onError?.("MLS_SETUP_FAILED");
        }
      }
      await delay(KEY_PACKAGE_RETRY_MS);
    }
  }

  /**
   * Shared relay set for both parties: the union of both users' DM relays (both
   * sides compute the same set since both know both npubs), so key packages,
   * welcomes and group messages all land on overlapping relays. DEFAULT_RELAYS
   * is always included, not just a last-resort fallback -- a brand-new account
   * has never published a relay list (fetchDmRelays returns []), so without
   * this it would rely entirely on the peer's relay set with zero redundancy
   * of its own, and a single unreachable/rejecting relay there silently stalls
   * the whole handshake. (Per-purpose relay routing is a later refinement.)
   */
  private async resolveRelays(): Promise<string[]> {
    if (!this.resumeExisting) {
      // Room-chat lines: every participant must resolve to the exact same
      // relay set, or the initiator's publish (key package/welcome) and the
      // receiver's inbox subscription can land on non-overlapping relays and
      // the handshake hangs forever. rankRelays() below picks per-session by
      // live latency -- exactly the kind of independent, non-deterministic
      // choice that causes that divergence -- so room-chat lines use the
      // static pool directly instead of ranking it. Also skips the per-party
      // NIP-17 relay discovery (fetchDmRelays), which costs ~6s (two
      // sequential lookups against a single hardcoded relay with no connect
      // timeout, so it can hang) and would only be unioned into
      // DEFAULT_RELAYS anyway.
      return [...DEFAULT_RELAYS];
    }
    // 1:1 DM lines: discover each party's published DM relays, unioned with
    // the defaults, then rank to the fastest reachable ones. A dead relay
    // (e.g. an unreachable LAN relay) scores Infinity and is dropped;
    // rankRelays falls back to the full list if fewer than 2 relays probe
    // reachable, so this never starves the handshake of relays.
    const [own, peer] = await Promise.all([
      fetchDmRelays(this.ownPubkeyHex as string),
      fetchDmRelays(this.peerPubkeyHex as string),
    ]);
    const candidates = [...new Set([...own, ...peer, ...DEFAULT_RELAYS])];
    return rankRelays(defaultPool() as unknown as SimplePool, candidates, MLS_RELAY_COUNT);
  }

  /**
   * Deterministic initiator = the smaller hex pubkey. The initiator fetches the
   * peer's key package, retrying indefinitely (while the socket is open and no
   * group exists yet) until it appears, then creates the group and sends the
   * welcome; the other side just waits for `onGroupJoined` via its inbox.
   *
   * No fixed give-up: the peer may open the chat well after we do (their own
   * relay-resolution + key-package publish can legitimately take a few
   * seconds), and there is no persistence (M2 deferred) to resume from later —
   * so this session's only chance to connect is to keep trying. `onError` fires
   * once as a soft timeout signal, not a stop condition.
   */
  private async establishGroup(): Promise<void> {
    if (!this.session || !this.peerPubkeyHex || !this.ownPubkeyHex) {
      return;
    }
    const isInitiator = this.ownPubkeyHex < this.peerPubkeyHex;
    if (!isInitiator) {
      log("non-initiator; waiting for welcome via inbox");
      return; // non-initiator joins when the welcome arrives (inbox → markReady)
    }

    const startedAt = Date.now();
    let timedOut = false;
    for (let attempt = 1; !this.closed && !this.groupId; attempt++) {
      // Let the fetch itself short-circuit as soon as a non-stale package
      // arrives, instead of always waiting out its EOSE timeout. The post-fetch
      // stale re-check below stays as a guard (belt and suspenders).
      const minCreatedAtSec = Math.floor(Date.now() / 1000) - STALE_KEY_PACKAGE_MAX_AGE_S;
      const fetched = await fetchPeerKeyPackage(this.peerPubkeyHex, this.relays, undefined, minCreatedAtSec);
      const ageS = fetched ? Math.round(Date.now() / 1000 - fetched.createdAt) : null;
      const stale = fetched !== null && ageS !== null && ageS > STALE_KEY_PACKAGE_MAX_AGE_S;
      log(
        `fetch peer key package attempt ${attempt}:`,
        !fetched ? "not found yet" : stale ? `found but STALE (age ${ageS}s), ignoring` : "found",
      );
      if (fetched && !stale) {
        const group = await this.session.createGroup(fetched.eventJson, this.relays);
        log("group created", group.mlsGroupId);
        this.markReady(group.mlsGroupId); // registers this group's listener + refreshes the shared inbox
        // Welcomes carry the group's ratchet tree and are large — a single relay
        // rejection (e.g. size limit) would leave the peer unable to join, so
        // retry until at least one relay accepts, checking the real result.
        for (let w = 1; !this.closed; w++) {
          const accepted = await sendWelcome(
            group.welcomeRumors[0],
            this.peerPubkeyHex,
            this.ownSk as Uint8Array,
            this.relays,
          );
          log(`welcome send attempt ${w}:`, accepted ? "accepted" : "rejected by all relays, retrying");
          if (accepted) {
            return;
          }
          await delay(KEY_PACKAGE_RETRY_MS);
        }
        return;
      }
      if (!timedOut && Date.now() - startedAt > HANDSHAKE_TIMEOUT_MS) {
        timedOut = true;
        this.handlers.onError?.("MLS_HANDSHAKE_TIMEOUT");
      }
      await delay(KEY_PACKAGE_RETRY_MS);
    }
  }

  private markReady(groupId: string): void {
    if (this.closed || this.groupId === groupId) {
      return;
    }
    // Switching away from a previously-resolved group (peer restarted and
    // welcomed us into a new one) — drop the stale listener first, or the
    // guard below would see `unregisterGroup` already set and skip
    // registering the new group entirely, leaving us listening to nothing
    // the peer still sends to.
    if (this.unregisterGroup) {
      this.unregisterGroup();
      this.unregisterGroup = null;
    }
    this.groupId = groupId;
    if (this.sharedInbox && !this.unregisterGroup) {
      this.unregisterGroup = this.sharedInbox.registerGroupListener(groupId, {
        onMessage: (m) => {
          log("group message received", m);
          this.handlers.onMessage?.(this.toChatMessage(m));
        },
        onError: (code) => {
          log("inbox error", code);
          this.handlers.onError?.(code);
        },
      });
      void this.sharedInbox.refresh();
    }
    if (!this.opened) {
      this.opened = true;
      this.handlers.onOpen?.();
    }
    if (this.pending.length > 0) {
      const queued = this.pending;
      this.pending = [];
      queued.forEach((text) => this.publish(text));
    }
    // Room-chat lines (resumeExisting: false) never replay history — this
    // conversation is meant to start genuinely empty every join, not surface
    // whatever an abandoned prior group happened to contain.
    if (this.resumeExisting) {
      void this.loadHistory(groupId);
    }
  }

  /**
   * Replay this group's decrypted message history from the (possibly
   * reload-restored) MLS engine. Without this, a reload mid-conversation
   * left the chat connected and able to send/receive new messages, but with
   * an empty message list -- the engine's own persisted MessageStorage had
   * the history the whole time, it just was never plumbed to the UI. Safe
   * to call every time `markReady` fires (fresh group, restored group, or a
   * rejoin via welcome): an empty history is harmless, and `onHistory`'s
   * handler in useChat.ts does a full-replace, not an append, so repeat
   * calls don't accumulate duplicates.
   */
  private async loadHistory(groupId: string): Promise<void> {
    if (!this.session || this.closed) {
      return;
    }
    try {
      const messages = await this.session.getMessages(groupId);
      log(`loaded ${messages.length} message(s) of history for group`, groupId);
      this.handlers.onHistory?.(messages.map((m) => this.toChatMessage(m)));
    } catch (e) {
      log("failed to load message history", e);
    }
  }

  private toChatMessage(m: { id: string; sender: string; content: string; createdAt: number }): ChatMessage {
    return {
      id: m.id,
      conversation_id: -1,
      sender_user_id: m.sender,
      body: m.content,
      created_at: new Date(m.createdAt * 1000).toISOString(),
    };
  }

  private publish(text: string): void {
    if (!this.session || !this.groupId) {
      return;
    }
    this.session
      .createMessage(this.groupId, text)
      .then((event) => sendGroupMessage(event, this.relays))
      .then((ok) => {
        if (!ok) {
          this.handlers.onError?.("PUBLISH_FAILED");
        }
      })
      .catch(() => this.handlers.onError?.("PUBLISH_FAILED"));
  }

  /**
   * Queue the message if the group handshake hasn't completed yet (flushed on
   * ready), otherwise publish immediately. Returns false only for empty/unusable
   * state, mirroring ChatSocket.send.
   */
  send(body: string): boolean {
    const text = body.trim();
    if (!text || !this.session) {
      return false;
    }
    if (!this.groupId) {
      this.pending.push(text);
      return true;
    }
    this.publish(text);
    return true;
  }

  close(): void {
    this.closed = true;
    this.unregisterWelcome?.();
    this.unregisterGroup?.();
    this.handlers.onClose?.();
  }
}
