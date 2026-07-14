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
	/** Optimistic-UI only. Absent for real, server-confirmed messages. */
	status?: "sending" | "sent" | "failed";
	/** Optimistic-UI only. Stable id for React keys + retry correlation while status is set. */
	clientId?: string;
}

export interface ChatSocketHandlers {
	onOpen?: () => void;
	onClose?: () => void;
	onHistory?: (messages: ChatMessage[]) => void;
	onMessage?: (message: ChatMessage) => void;
	onError?: (code: string) => void;
	/** Fired on a disconnect->reconnect transition (T3). ChatSocket never calls this — the WS transport has its own pre-existing reconnect path. */
	onReconnected?: () => void;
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

	/** Sends a chat message body over the socket. No-op if not yet open. */
	send(body: string): boolean {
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
			let payload: any;
			try {
				payload = JSON.parse(event.data as string);
			} catch {
				return;
			}
			switch (payload?.type) {
				case "history":
					this.handlers.onHistory?.(Array.isArray(payload.messages) ? payload.messages : []);
					break;
				case "message":
					this.handlers.onMessage?.(payload as ChatMessage);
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
