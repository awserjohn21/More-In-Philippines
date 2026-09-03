import { SimplePool, nip19, nip17, getPublicKey, type Event as NostrEvent } from "nostr-tools";
import type { SubCloser } from "nostr-tools/abstract-pool";
import type { ChatAttachment, ChatMessage, ChatSocketHandlers } from "./chatSocket";
import { idCompare } from "./chatMessageOrder";
import { convertToHex, fetchDmRelays, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { getNamespacedAccountInfo } from "./AuthContext";
import { rankRelays } from "./relayScoring";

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

// enableReconnect/enablePing turn on the library's own exponential-backoff
// reconnection and ping/pong health-checks for every relay this pool touches
// (T3) — no need to hand-roll either.
const pool = new SimplePool({ enableReconnect: true, enablePing: true });
const EOSE_TIMEOUT_MS = 4_000;
const CONNECTIVITY_POLL_MS = 3_000;

/**
 * `pool.publish()` resolves (not rejects) with a "connection failure: ..."
 * string when a relay can't even be reached, but rejects or resolves with a
 * real ack reason on other outcomes — so a settled promise's `status` alone
 * isn't enough to tell success from failure. Checked directly against the
 * library's own source (`abstract-pool.js`), not assumed.
 */
const isPublishSuccess = (result: PromiseSettledResult<string>): boolean =>
	result.status === "fulfilled" && !result.value.startsWith("connection failure:");

const sortByCreatedAt = (list: ChatMessage[]): ChatMessage[] => {
	const next = [...list];
	next.sort((a, b) => {
		const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
		return t !== 0 ? t : idCompare(a.id, b.id);
	});
	return next;
};

/**
 * Resolves a pubkey's DM relays, then ranks them by measured latency (T4),
 * capping to the fastest reachable few instead of handing the whole list to
 * `subscribeMany`/`publish` (which fan out to every relay they're given
 * concurrently, so a smaller list is what actually reduces connection
 * overhead — reordering alone wouldn't).
 */
async function resolveRelays(pubkeyHex: string): Promise<string[]> {
	const relays = await fetchDmRelays(pubkeyHex);
	if (relays.length === 0) {
		return DEFAULT_RELAYS;
	}
	return rankRelays(pool, relays);
}

/**
 * Resolves the current user's nsec, wraps `body` for `peerNpub` (plus a
 * self-addressed copy), and publishes both. Returns `false` synchronously
 * for known-unusable states (no nsec, NIP-07 signer, invalid npub).
 * Otherwise awaits the peer-relay publishes and returns `true` only if at
 * least one relay actually accepted the peer's copy (T3 — this used to
 * return `true` as soon as a publish merely started, silently swallowing
 * total failures). The self-addressed echo copy's outcome is non-fatal —
 * it's a nice-to-have for the sender's own view, not the delivery signal.
 * Exported standalone so one-off sends (e.g. booking/payment notifications)
 * don't need a live `NostrDmSocket` conversation open.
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

		void Promise.allSettled(pool.publish(ownRelays, selfWrap)); // best-effort echo, non-fatal
		const peerResults = await Promise.allSettled(pool.publish(peerRelays, peerWrap));
		return peerResults.some(isPublishSuccess);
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
	private readRelays: string[] = [];
	private connectivityTimer: ReturnType<typeof setInterval> | null = null;
	private wasConnected = false;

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
		this.readRelays = await resolveRelays(this.ownPubkeyHex);
		if (this.closed) {
			return;
		}

		this.eoseTimer = setTimeout(() => this.flushHistory(), EOSE_TIMEOUT_MS);
		this.subCloser = pool.subscribeMany(
			this.readRelays,
			{ kinds: [1059], "#p": [this.ownPubkeyHex] },
			{
				onevent: (event) => this.handleEvent(event),
				oneose: () => this.flushHistory(),
			},
		);
		this.wasConnected = true;
		this.handlers.onOpen?.();
		this.connectivityTimer = setInterval(() => this.checkConnectivity(), CONNECTIVITY_POLL_MS);
	}

	/**
	 * `pool.subscribeMany`'s `enableReconnect` handles reconnecting the
	 * underlying relay connections, but the library exposes no
	 * disconnect/reconnect event — only a pollable snapshot (T3). At least
	 * one connected read relay counts as "connected," matching Nostr's
	 * redundant-relay design; a false->true transition also fires
	 * `onReconnected` so callers can retry anything that failed mid-outage.
	 */
	private checkConnectivity(): void {
		if (this.readRelays.length === 0) {
			return;
		}
		const status = pool.listConnectionStatus();
		const connected = this.readRelays.some((url) => status.get(url));

		if (this.wasConnected && !connected) {
			this.wasConnected = false;
			this.handlers.onClose?.();
		} else if (!this.wasConnected && connected) {
			this.wasConnected = true;
			this.handlers.onOpen?.();
			this.handlers.onReconnected?.();
		}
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

	/**
	 * Sends via {@link sendNostrDm}. Synchronous checks mirror ChatSocket.send's
	 * "not ready" false. A total publish failure surfaces through `onError`
	 * near-immediately (T3), instead of only being noticed via the caller's
	 * own multi-second optimistic-send timeout.
	 */
	/**
	 * `attachments` is accepted only so this transport's signature matches `MlsChatSocket`'s for
	 * `useChat`'s polymorphic `socketRef.current?.send(...)` call -- this NIP-17 transport
	 * doesn't support attachments (AD-101 targets the MLS chat only) and silently ignores it.
	 */
	send(body: string, attachments?: ChatAttachment[]): boolean {
		void attachments;
		const text = body.trim();
		if (!text || !this.ownPubkeyHex || !this.peerPubkeyHex) {
			return false;
		}
		sendNostrDm(this.peerNpub, text).then((ok) => {
			if (!ok) {
				this.handlers.onError?.("PUBLISH_FAILED");
			}
		});
		return true;
	}

	close(): void {
		this.closed = true;
		if (this.eoseTimer) {
			clearTimeout(this.eoseTimer);
			this.eoseTimer = null;
		}
		if (this.connectivityTimer) {
			clearInterval(this.connectivityTimer);
			this.connectivityTimer = null;
		}
		this.subCloser?.close();
		this.handlers.onClose?.();
	}
}
