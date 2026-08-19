import { nip19 } from "nostr-tools";
import { parseImetaTag, type ChatAttachment, type ChatMessage, type ChatSocketHandlers } from "./chatSocket";
import { convertToHex, fetchDmRelays, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "./AuthContext";
import type { EncryptedAttachment, MlsSession } from "./mlsEngine";
import { getSharedMlsSession, ensureOwnKeyPackagePublished } from "./mlsEngineShared";
import {
  fetchPeerKeyPackage,
  sendWelcome,
  sendGroupMessage,
  openInbox,
  type Inbox,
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

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const log = (...args: unknown[]) => console.debug("[mls]", ...args);

export class MlsChatSocket {
  private handlers: ChatSocketHandlers;
  private peerPubkeyHex: string | null;
  private ownSk: Uint8Array | null = null;
  private ownPubkeyHex: string | null = null;
  private session: MlsSession | null = null;
  private inbox: Inbox | null = null;
  private relays: string[] = [];
  private groupId: string | null = null;
  private opened = false;
  private closed = false;
  private pending: Array<{ text: string; attachments?: ChatAttachment[] }> = [];

  constructor(peerNpub: string, handlers: ChatSocketHandlers) {
    this.handlers = handlers;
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

    this.inbox = openInbox(
      session,
      ownPubkeyHex,
      this.ownSk as Uint8Array,
      this.relays,
      {
        onMessage: (m) => {
          log("group message received", m);
          this.handlers.onMessage?.(this.toChatMessage(m));
        },
        onGroupJoined: (g) => {
          log("joined group via welcome", g.mlsGroupId);
          this.markReady(g.mlsGroupId);
        },
        onError: (code) => {
          log("inbox error", code);
          this.handlers.onError?.(code);
        },
      },
    );

    // A group with this peer may already exist in a restored snapshot (AD-65
    // M2) -- e.g. this exact chat, from before a reload. `this.groupId` is
    // per-socket-instance and starts null every time regardless, so without
    // this check `establishGroup()` would fetch-and-create a brand new
    // (redundant) group instead of recognizing the one it already has, and
    // this socket would never call `onOpen` even though the inbox's own
    // `refresh()` is already decrypting this group's incoming messages fine.
    const existingGroupId = await this.findExistingGroupWithPeer(session, ownPubkeyHex);
    if (existingGroupId) {
      log("found existing group with this peer from restored session", existingGroupId);
      this.markReady(existingGroupId);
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
    const [own, peer] = await Promise.all([
      fetchDmRelays(this.ownPubkeyHex as string),
      fetchDmRelays(this.peerPubkeyHex as string),
    ]);
    return [...new Set([...own, ...peer, ...DEFAULT_RELAYS])];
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
      const fetched = await fetchPeerKeyPackage(this.peerPubkeyHex, this.relays);
      const ageS = fetched ? Math.round(Date.now() / 1000 - fetched.createdAt) : null;
      const stale = fetched !== null && ageS !== null && ageS > STALE_KEY_PACKAGE_MAX_AGE_S;
      log(
        `fetch peer key package attempt ${attempt}:`,
        !fetched ? "not found yet" : stale ? `found but STALE (age ${ageS}s), ignoring` : "found",
      );
      if (fetched && !stale) {
        const group = await this.session.createGroup(fetched.eventJson, this.relays);
        log("group created", group.mlsGroupId);
        this.markReady(group.mlsGroupId);
        await this.inbox?.refresh(); // subscribe to the new group's message feed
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
    if (this.closed) {
      return;
    }
    this.groupId = groupId;
    if (!this.opened) {
      this.opened = true;
      this.handlers.onOpen?.();
    }
    if (this.pending.length > 0) {
      const queued = this.pending;
      this.pending = [];
      queued.forEach(({ text, attachments }) => this.publish(text, attachments));
    }
    void this.loadHistory(groupId);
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

  private toChatMessage(m: { id: string; sender: string; content: string; tags: string[][]; createdAt: number }): ChatMessage {
    const attachments = m.tags
      .filter((t) => t[0] === "imeta")
      .map(parseImetaTag)
      .filter((a): a is ChatAttachment => a !== null);
    return {
      id: m.id,
      conversation_id: -1,
      sender_user_id: m.sender,
      body: m.content,
      created_at: new Date(m.createdAt * 1000).toISOString(),
      ...(attachments.length > 0 ? { attachments } : {}),
    };
  }

  /**
   * `tagsJson` wraps each attachment's already-built `imeta` tag (itself a JSON array of
   * strings, `imetaTagJson`) into the outer JSON-array-of-tags `createMessage` expects --
   * `imetaTag()` returns one tag's worth of values, not the outer wrapper.
   */
  private publish(text: string, attachments?: ChatAttachment[]): void {
    if (!this.session || !this.groupId) {
      return;
    }
    const tagsJson = attachments?.length
      ? JSON.stringify(attachments.map((a) => JSON.parse(a.imetaTagJson)))
      : "[]";
    this.session
      .createMessage(this.groupId, text, tagsJson)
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
   * state, mirroring ChatSocket.send. `attachments` alone (empty `body`) is valid --
   * an attachment-only message is a normal case (M4), not an error.
   */
  send(body: string, attachments?: ChatAttachment[]): boolean {
    const text = body.trim();
    if ((!text && !attachments?.length) || !this.session) {
      return false;
    }
    if (!this.groupId) {
      this.pending.push({ text, attachments });
      return true;
    }
    this.publish(text, attachments);
    return true;
  }

  /**
   * Encrypts `bytes` against this conversation's active MLS group (AD-101 M4) so the compose
   * UI can upload it to Blossom -- this class holds no Blossom-transport code itself, so the
   * caller uploads the returned ciphertext and then calls `buildImetaTag` once it knows the
   * blob's URL, to get the tag to pass into `send()`. Throws if the group handshake hasn't
   * completed yet; callers should gate the attach button on `status === "open"`, same as
   * sending text.
   */
  async encryptForUpload(
    bytes: Uint8Array,
    mime: string,
    filename: string,
    maxSizeBytes: number,
  ): Promise<{ attachment: EncryptedAttachment; buildImetaTag: (url: string) => Promise<string> }> {
    if (!this.session || !this.groupId) {
      throw new Error("MLS group is not ready yet");
    }
    const session = this.session;
    const groupId = this.groupId;
    const attachment = await session.encryptAttachment(groupId, bytes, mime, filename, maxSizeBytes);
    return { attachment, buildImetaTag: (url: string) => session.imetaTag(groupId, attachment, url) };
  }

  /**
   * Decrypts a downloaded Blossom blob against this conversation's active MLS group
   * (AD-101 M4). `imetaTagJson` is a {@link ChatAttachment.imetaTagJson} value, i.e. the exact
   * tag the message carried.
   */
  async decryptDownload(imetaTagJson: string, ciphertext: Uint8Array): Promise<Uint8Array> {
    if (!this.session || !this.groupId) {
      throw new Error("MLS group is not ready yet");
    }
    return this.session.decryptAttachment(this.groupId, imetaTagJson, ciphertext);
  }

  close(): void {
    this.closed = true;
    this.inbox?.close();
    this.handlers.onClose?.();
  }
}
