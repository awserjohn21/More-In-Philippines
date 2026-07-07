import { nip19 } from "nostr-tools";
import type { ChatMessage, ChatSocketHandlers } from "./chatSocket";
import { convertToHex, fetchDmRelays, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "./AuthContext";
import { createEngine, type MlsSession } from "./mlsEngine";
import {
  publishKeyPackage,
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

const KEY_PACKAGE_FETCH_RETRIES = 5;
const KEY_PACKAGE_RETRY_MS = 1_500;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  private pending: string[] = [];

  constructor(peerNpub: string, handlers: ChatSocketHandlers) {
    this.handlers = handlers;
    this.peerPubkeyHex = convertToHex(peerNpub);

    const accountInfo = getNamespacedAccountInfo();
    if (accountInfo.signerType === "nip-07") {
      this.handlers.onError?.("NIP07_UNSUPPORTED");
      return;
    }
    if (!accountInfo.nsec || !this.peerPubkeyHex) {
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
      this.handlers.onError?.("INVALID_NSEC");
      return;
    }

    void this.setup(accountInfo.nsec as string);
  }

  private async setup(nsec: string): Promise<void> {
    try {
      this.session = await createEngine(nsec);
      this.ownPubkeyHex = await this.session.publicKeyHex();
      if (this.closed || !this.peerPubkeyHex) {
        return;
      }
      this.relays = await this.resolveRelays();

      await publishKeyPackage(this.session, this.relays);
      if (this.closed) {
        return;
      }

      this.inbox = openInbox(
        this.session,
        this.ownPubkeyHex,
        this.ownSk as Uint8Array,
        this.relays,
        {
          onMessage: (m) => this.handlers.onMessage?.(this.toChatMessage(m)),
          onGroupJoined: (g) => this.markReady(g.mlsGroupId),
          onError: (code) => this.handlers.onError?.(code),
        },
      );

      await this.establishGroup();
    } catch {
      if (!this.closed) {
        this.handlers.onError?.("MLS_SETUP_FAILED");
      }
    }
  }

  /**
   * Shared relay set for both parties: the union of both users' DM relays (both
   * sides compute the same set since both know both npubs), so key packages,
   * welcomes and group messages all land on overlapping relays. Falls back to
   * DEFAULT_RELAYS. (Per-purpose relay routing is a later refinement.)
   */
  private async resolveRelays(): Promise<string[]> {
    const [own, peer] = await Promise.all([
      fetchDmRelays(this.ownPubkeyHex as string),
      fetchDmRelays(this.peerPubkeyHex as string),
    ]);
    const merged = [...new Set([...own, ...peer])];
    return merged.length > 0 ? merged : DEFAULT_RELAYS;
  }

  /**
   * Deterministic initiator = the smaller hex pubkey. The initiator fetches the
   * peer's key package (retrying until it appears), creates the group and sends
   * the welcome; the other side just waits for `onGroupJoined` via its inbox.
   */
  private async establishGroup(): Promise<void> {
    if (!this.session || !this.peerPubkeyHex || !this.ownPubkeyHex) {
      return;
    }
    const isInitiator = this.ownPubkeyHex < this.peerPubkeyHex;
    if (!isInitiator) {
      return; // non-initiator joins when the welcome arrives (inbox → markReady)
    }

    for (let i = 0; i < KEY_PACKAGE_FETCH_RETRIES && !this.closed; i++) {
      const peerKeyPackage = await fetchPeerKeyPackage(this.peerPubkeyHex, this.relays);
      if (peerKeyPackage) {
        const group = await this.session.createGroup(peerKeyPackage, this.relays);
        this.markReady(group.mlsGroupId);
        await this.inbox?.refresh(); // subscribe to the new group's message feed
        await sendWelcome(group.welcomeRumors[0], this.peerPubkeyHex, this.ownSk as Uint8Array, this.relays);
        return;
      }
      await delay(KEY_PACKAGE_RETRY_MS);
    }
    // Peer never published a key package (never opened the chat). Stay in the
    // pre-open state; useChat shows "connecting" until both sides have connected.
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
      queued.forEach((text) => this.publish(text));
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
    this.inbox?.close();
    this.handlers.onClose?.();
  }
}
