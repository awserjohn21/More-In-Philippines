import { CHAT_WS_URL } from "../../config/api";
import { useTokenState } from "../States/AuthStates";

/**
 * Encrypted 1:1 chat WebSocket client. Replaces the Nostr NIP-04 DM utilities
 * (senddm.ts / receivedm.ts): messages now travel over our own backend and are
 * persisted + encrypted at rest in Postgres.
 *
 * Each socket is scoped to a single conversation, identified by the peer's npub.
 * The backend authenticates the upgrade via the access token passed as a query
 * param (browsers cannot set headers on `new WebSocket(...)`). Reconnects use
 * exponential backoff, matching the app's other WebSocket clients.
 */

/**
 * An encrypted file attached to a chat message (AD-101 M3). Currently only ever populated
 * by the MLS transport (`mlsChatSocket.ts`) -- the WebSocket/NIP-17 transports don't attach
 * anything to this field, so it's additive for them.
 */
export interface ChatAttachment {
	/** Blossom URL the encrypted blob can be fetched from. */
	url: string;
	/** MIME type as passed to mdk's encryptor -- may be `application/octet-stream` for the Office/OpenDocument escape hatch (M4 picks the icon from `filename`'s extension in that case, not this field). */
	mime: string;
	filename: string;
	/**
	 * Hex SHA-256 of the *plaintext*, i.e. the imeta tag's `x` field (mdk's `original_hash`) --
	 * NOT the ciphertext content-address hash embedded in `url`. Present identically on the
	 * pre-send optimistic entry (parsed right after building the tag, before upload) and on the
	 * self-echoed message (parsed from the received tag), which is exactly what optimistic-send
	 * reconciliation in `useChat.ts` needs and nothing else in this file requires.
	 */
	plaintextSha256: string;
	originalSize?: number;
	encryptedSize?: number;
	/** `"WxH"`, only present for images. */
	dimensions?: string;
	thumbhash?: string;
	/** The raw `imeta` tag (JSON array of strings, `tag[0] === "imeta"`) exactly as sent/received -- pass verbatim to `decryptAttachment`. */
	imetaTagJson: string;
}

export interface ChatMessage {
	/** Numeric under the WebSocket transport (Postgres serial); a real Nostr event/rumor id (hex string) under the Nostr transport. */
	id: string | number;
	conversation_id: number;
	/** Numeric Postgres user id (WebSocket transport) or a hex pubkey (Nostr transport). */
	sender_user_id: string | number;
	recipient_user_id?: string | number;
	body: string;
	created_at: string;
	delivered_at?: string | null;
	read_at?: string | null;
	/** Optimistic-UI only for "sending"/"failed" -- absent for a real, confirmed message.
	 * "delivered" is different: it's set directly on an already-real, already-confirmed
	 * message (MLS transport only, once the peer acks it -- see MlsChatSocket's ACK_OF_TAG),
	 * so it has no `clientId` and isn't part of the optimistic-send bookkeeping at all. */
	status?: "sending" | "sent" | "failed" | "delivered";
	/** Optimistic-UI only. Stable id for React keys + retry correlation while status is set. */
	clientId?: string;
	/** Present only on the MLS transport when the message carries file attachments (AD-101). */
	attachments?: ChatAttachment[];
}

/**
 * Parses a single received `imeta` tag (as emitted by `MlsMessage.tags` / `MlsIncoming.tags`)
 * back into a {@link ChatAttachment}. Returns `null` for a malformed tag (missing a required
 * field) rather than throwing, so one bad tag can't take down history replay for an entire
 * conversation -- the caller just drops it.
 */
export function parseImetaTag(tag: string[]): ChatAttachment | null {
	if (tag[0] !== "imeta") {
		return null;
	}
	let url: string | undefined;
	let mime: string | undefined;
	let filename: string | undefined;
	let plaintextSha256: string | undefined;
	let dimensions: string | undefined;
	let thumbhash: string | undefined;

	for (const entry of tag.slice(1)) {
		const spaceIdx = entry.indexOf(" ");
		if (spaceIdx === -1) {
			continue;
		}
		const key = entry.slice(0, spaceIdx);
		const value = entry.slice(spaceIdx + 1);
		switch (key) {
			case "url":
				url = value;
				break;
			case "m":
				mime = value;
				break;
			case "filename":
				filename = value;
				break;
			case "x":
				plaintextSha256 = value;
				break;
			case "dim":
				dimensions = value;
				break;
			case "thumbhash":
				thumbhash = value;
				break;
		}
	}

	if (!url || !mime || !filename || !plaintextSha256) {
		return null;
	}

	return {
		url,
		mime,
		filename,
		plaintextSha256,
		dimensions,
		thumbhash,
		imetaTagJson: JSON.stringify(tag),
	};
}

export interface ChatSocketHandlers {
	onOpen?: () => void;
	onClose?: () => void;
	onHistory?: (messages: ChatMessage[]) => void;
	onMessage?: (message: ChatMessage) => void;
	onError?: (code: string) => void;
	/** Fired on a disconnect->reconnect transition (T3). ChatSocket never calls this — the WS transport has its own pre-existing reconnect path. */
	onReconnected?: () => void;
	/** MLS 1:1 only: history is loaded and anything undelivered (files included) has been
	 * sent again. A background catch-up waits for this before closing. */
	onRecovered?: () => void;
	/** Fires when one of our OWN sent messages is acknowledged as received/decrypted by the
	 * peer. MLS transport only, and only for resumeExisting (1:1 DM) conversations — ChatSocket
	 * and NostrDmSocket never call this. Typed as `ChatMessage["id"]` (string | number) even
	 * though the MLS transport only ever passes a string, so callers can match it against any
	 * transport's message ids without a cast. */
	onAck?: (originalMessageId: ChatMessage["id"]) => void;
}

/**
 * Every frame the backend sends (`websockets/chat.rs`). Deliberately separate from
 * `ChatMessage`, which models a message body and is shared with the Nostr/MLS transport — this
 * is only the envelope this socket sees.
 *
 * Note `message` carries the message fields inline on the envelope rather than nested, and
 * omits `delivered_at`/`read_at`, which `history` always sends (as null when unset). That is
 * why those two are optional on `ChatMessage` and cannot be tightened.
 */
type ChatServerFrame =
	| { type: "history"; messages: ChatMessage[] }
	| ({ type: "message" } & ChatMessage)
	| { type: "error"; code?: string };

/**
 * Accepts anything carrying a string `type` — the one field every frame guarantees. This is an
 * assertion, not full validation: it deliberately does not verify `messages` or the message
 * fields, which the switch below still guards at the point of use. Its job is only to get off
 * `unknown` safely enough to read `type`.
 */
function isServerFrame(value: unknown): value is ChatServerFrame {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { type?: unknown }).type === "string"
	);
}

const MAX_BACKOFF_MS = 15_000;
const BASE_BACKOFF_MS = 1_000;

export class ChatSocket {
	private peerNpub: string;
	private handlers: ChatSocketHandlers;
	private ws: WebSocket | null = null;
	private closedByCaller = false;
	private reconnectAttempts = 0;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(peerNpub: string, handlers: ChatSocketHandlers) {
		this.peerNpub = peerNpub;
		this.handlers = handlers;
		this.connect();
	}

	/**
	 * Sends a chat message body over the socket. No-op if not yet open.
	 * `attachments` is accepted only so this transport's signature matches `MlsChatSocket`'s for
	 * `useChat`'s polymorphic `socketRef.current?.send(...)` call -- this WebSocket transport
	 * doesn't support attachments (AD-101 targets the MLS chat only) and silently ignores it.
	 */
	send(body: string, attachments?: ChatAttachment[]): boolean {
		void attachments;
		const text = body.trim();
		if (!text || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
			return false;
		}
		this.ws.send(JSON.stringify({ type: "message", body: text }));
		return true;
	}

	/** Permanently closes the socket and stops reconnecting. */
	close(): void {
		this.closedByCaller = true;
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this.ws?.close();
		this.ws = null;
	}

	private connect(): void {
		const token = useTokenState.getState().accessToken;
		if (!token) {
			this.handlers.onError?.("NO_TOKEN");
			this.scheduleReconnect();
			return;
		}

		const url = `${CHAT_WS_URL}/ws/dm/${encodeURIComponent(this.peerNpub)}?token=${encodeURIComponent(token)}`;
		const ws = new WebSocket(url);
		this.ws = ws;

		ws.onopen = () => {
			this.reconnectAttempts = 0;
			this.handlers.onOpen?.();
		};

		ws.onmessage = (event: MessageEvent) => {
			// `unknown`, not the frame union: this is whatever arrived over a socket, so it is
			// narrowed below rather than asserted to be well-formed on arrival.
			let payload: unknown;
			try {
				payload = JSON.parse(event.data as string);
			} catch {
				return;
			}
			if (!isServerFrame(payload)) return;
			switch (payload.type) {
				case "history":
					this.handlers.onHistory?.(Array.isArray(payload.messages) ? payload.messages : []);
					break;
				case "message":
					this.handlers.onMessage?.(payload);
					break;
				case "error":
					this.handlers.onError?.(payload.code ?? "UNKNOWN");
					break;
			}
		};

		ws.onclose = () => {
			this.handlers.onClose?.();
			if (!this.closedByCaller) {
				this.scheduleReconnect();
			}
		};

		ws.onerror = () => {
			// onclose follows; reconnect handled there.
			ws.close();
		};
	}

	private scheduleReconnect(): void {
		if (this.closedByCaller || this.reconnectTimer) {
			return;
		}
		const delay = Math.min(BASE_BACKOFF_MS * 2 ** this.reconnectAttempts, MAX_BACKOFF_MS);
		this.reconnectAttempts += 1;
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			if (!this.closedByCaller) {
				this.connect();
			}
		}, delay);
	}
}
