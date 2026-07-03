import { SimplePool, nip19, nip17, getPublicKey, type Event as NostrEvent, type SubCloser } from "nostr-tools";
import type { ChatMessage, ChatSocketHandlers } from "./chatSocket";
import { idCompare } from "./chatMessageOrder";
import { convertToHex, fetchDmRelays, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "./AuthContext";

/**
 * NIP-17 gift-wrapped DM transport (T5). Implements the same
 * constructor/handlers contract as {@link ChatSocket} so `useChat.ts` can
 * swap transports without changing its own logic.
 *
 * Sends via {@link sendNostrDm}, which uses `nip17.wrapManyEvents` to wrap a
 * copy for the peer AND a self-addressed copy — the library's standard way
 * to let the sender's own subscription see their own sent message, since a
 * lone `wrapEvent` call only ever addresses the recipient.
 */

const pool = new SimplePool();
const EOSE_TIMEOUT_MS = 4_000;

const sortByCreatedAt = (list: ChatMessage[]): ChatMessage[] => {
	const next = [...list];
	next.sort((a, b) => {
		const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
		return t !== 0 ? t : idCompare(a.id, b.id);
	});
	return next;
};

async function resolveRelays(pubkeyHex: string): Promise<string[]> {
	const relays = await fetchDmRelays(pubkeyHex);
	return relays.length > 0 ? relays : DEFAULT_RELAYS;
}

/**
 * Resolves the current user's nsec, wraps `body` for `peerNpub` (plus a
 * self-addressed copy), and publishes both. Returns `false` synchronously
 * for known-unusable states (no nsec, NIP-07 signer, invalid npub); a
 * publish attempt having started is otherwise enough to return `true`,
 * matching `ChatSocket.send`'s no-ack contract. Exported standalone so
 * one-off sends (e.g. booking/payment notifications) don't need a live
 * `NostrDmSocket` conversation open.
 */
export async function sendNostrDm(peerNpub: string, body: string): Promise<boolean> {
	const text = body.trim();
	if (!text) {
		return false;
	}

	const accountInfo = getNamespacedAccountInfo();
	if (accountInfo.signerType === "nip-07" || !accountInfo.nsec) {
		return false;
	}

	const peerPubkeyHex = convertToHex(peerNpub);
	if (!peerPubkeyHex) {
		return false;
	}

	try {
		const decoded = nip19.decode(accountInfo.nsec as string);
		if (decoded.type !== "nsec") {
			return false;
		}
		const ownSk = decoded.data as Uint8Array;

		const [selfWrap, peerWrap] = nip17.wrapManyEvents(ownSk, [{ publicKey: peerPubkeyHex }], text);
		const ownPubkeyHex = getPublicKey(ownSk);

		const [ownRelays, peerRelays] = await Promise.all([
			resolveRelays(ownPubkeyHex),
			resolveRelays(peerPubkeyHex),
		]);

		pool.publish(peerRelays, peerWrap);
		pool.publish(ownRelays, selfWrap);
		return true;
	} catch {
		return false;
	}
}

export class NostrDmSocket {
	private peerNpub: string;
	private handlers: ChatSocketHandlers;
	private peerPubkeyHex: string | null;
	private ownSk: Uint8Array | null = null;
	private ownPubkeyHex: string | null = null;
	private subCloser: SubCloser | null = null;
	private seenWrapIds = new Set<string>();
	private historyBuffer: ChatMessage[] = [];
	private historyFlushed = false;
	private eoseTimer: ReturnType<typeof setTimeout> | null = null;
	private closed = false;

	constructor(peerNpub: string, handlers: ChatSocketHandlers) {
		this.peerNpub = peerNpub;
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
			this.ownPubkeyHex = getPublicKey(this.ownSk);
		} catch {
			this.handlers.onError?.("INVALID_NSEC");
			return;
		}

		void this.subscribe();
	}

	private async subscribe(): Promise<void> {
		if (!this.ownPubkeyHex) {
			return;
		}
		const readRelays = await resolveRelays(this.ownPubkeyHex);
		if (this.closed) {
			return;
		}

		this.eoseTimer = setTimeout(() => this.flushHistory(), EOSE_TIMEOUT_MS);
		this.subCloser = pool.subscribeMany(
			readRelays,
			{ kinds: [1059], "#p": [this.ownPubkeyHex] },
			{
				onevent: (event) => this.handleEvent(event),
				oneose: () => this.flushHistory(),
			},
		);
		this.handlers.onOpen?.();
	}

	private handleEvent(event: NostrEvent): void {
		if (this.seenWrapIds.has(event.id)) {
			return;
		}
		this.seenWrapIds.add(event.id);

		if (!this.ownSk || !this.ownPubkeyHex || !this.peerPubkeyHex) {
			return;
		}

		let rumor;
		try {
			rumor = nip17.unwrapEvent(event, this.ownSk);
		} catch {
			return; // Not decryptable by us / not meant for this conversation — expected steady-state noise.
		}

		if (rumor.pubkey !== this.peerPubkeyHex && rumor.pubkey !== this.ownPubkeyHex) {
			return; // Belongs to a different conversation sharing this relay/subscription.
		}

		const message: ChatMessage = {
			id: rumor.id,
			conversation_id: -1,
			sender_user_id: rumor.pubkey,
			body: rumor.content,
			created_at: new Date(rumor.created_at * 1000).toISOString(),
		};

		if (!this.historyFlushed) {
			this.historyBuffer.push(message);
		} else {
			this.handlers.onMessage?.(message);
		}
	}

	private flushHistory(): void {
		if (this.historyFlushed) {
			return;
		}
		this.historyFlushed = true;
		if (this.eoseTimer) {
			clearTimeout(this.eoseTimer);
			this.eoseTimer = null;
		}
		this.handlers.onHistory?.(sortByCreatedAt(this.historyBuffer));
		this.historyBuffer = [];
	}

	/** Sends via {@link sendNostrDm}. Synchronous checks mirror ChatSocket.send's "not ready" false. */
	send(body: string): boolean {
		const text = body.trim();
		if (!text || !this.ownPubkeyHex || !this.peerPubkeyHex) {
			return false;
		}
		void sendNostrDm(this.peerNpub, text);
		return true;
	}

	close(): void {
		this.closed = true;
		if (this.eoseTimer) {
			clearTimeout(this.eoseTimer);
			this.eoseTimer = null;
		}
		this.subCloser?.close();
		this.handlers.onClose?.();
	}
}
