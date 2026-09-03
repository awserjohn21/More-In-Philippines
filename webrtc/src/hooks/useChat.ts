import { useCallback, useEffect, useRef, useState } from "react";
import { ChatSocket, type ChatAttachment, type ChatMessage, type ChatSocketHandlers } from "../components/Utils/chatSocket";
import { idCompare } from "../components/Utils/chatMessageOrder";
import { NostrDmSocket } from "../components/Utils/nostrDmSocket";
import { MlsChatSocket } from "../components/Utils/mlsChatSocket";
import { isMlsSupported } from "../components/Utils/mlsEngine";
import { getCachedMessages, putCachedMessages } from "../components/Utils/chatCache";
import { useTokenState } from "../components/States/AuthStates";
import { getNamespacedAccountInfo } from "../components/Utils/AuthContext";
import { convertToHex } from "../components/Utils/NostrUtilsGlobal";
import { CHAT_TRANSPORT } from "../config/api";

export type ChatStatus = "idle" | "connecting" | "open" | "closed" | "unavailable";

const SEND_TIMEOUT_MS = 9_000;
/** Sentinel attribution for optimistic entries: real Postgres serial ids and Nostr pubkeys are never this. */
const OPTIMISTIC_SENDER_ID = -1;
/**
 * Transports keyed on the Nostr identity: `sender_user_id` is the sender's hex
 * pubkey, the peer id is `convertToHex(peerNpub)`, and an nsec-based login is
 * required (NIP-07 unsupported). Both NIP-17 (nostr) and Marmot/MLS (mls) share
 * this model, so attribution/reconciliation logic treats them identically.
 * A function (not a module-level const) so `CHAT_TRANSPORT` is read lazily at
 * call time, not at import.
 */
const usesNostrIdentity = () => CHAT_TRANSPORT === "nostr" || CHAT_TRANSPORT === "mls";

const sortMessages = (list: ChatMessage[]) => {
	const next = [...list];
	next.sort((a, b) => {
		const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
		return t !== 0 ? t : idCompare(a.id, b.id);
	});
	return next;
};

/**
 * Drives a single 1:1 conversation over the encrypted chat WebSocket.
 *
 * Opens a {@link ChatSocket} for `peerNpub`, replays history on connect, merges
 * live messages (deduped by id, kept oldest-first), and exposes a `sendMessage`
 * action. Closing/reopening is handled automatically when `peerNpub` changes.
 * Pass `null` to keep the hook idle (no socket).
 *
 * Sends are optimistic: `sendMessage` immediately inserts a client-side entry
 * with `status: "sending"` (attributed via a sentinel id so callers' existing
 * `sender_user_id !== peerUserId` checks classify it as "mine"), which is
 * reconciled away once a real message with matching body arrives, or flipped
 * to `status: "failed"` on send failure, timeout, or a server error frame.
 * Pass `peerUserId` (the other party's numeric Postgres id) so the WebSocket
 * transport's attribution/reconciliation can tell "mine" apart from
 * "theirs"; omit it only if the caller doesn't have it yet (attribution then
 * falls back to "assume mine"). Unused by the Nostr transport, which derives
 * the peer's hex pubkey from `peerNpub` itself and never needs to guess.
 *
 * Also returns `resolvedPeerId` — whichever identifier actually represents
 * "the peer" for the active transport (their hex pubkey under Nostr, the
 * passed-through `peerUserId` under WebSocket). Callers should use this
 * (not their own transport-specific comparison) for any "is this message
 * mine" UI logic, so that check never has to be duplicated/kept in sync by
 * hand in more than one place.
 *
 * Transport is chosen via `CHAT_TRANSPORT` (`src/config/api.ts`): the
 * WebSocket+Postgres backend (`ChatSocket`, default) or NIP-17 gift-wrapped
 * Nostr DMs (`NostrDmSocket`, opt-in via `VITE_CHAT_TRANSPORT=nostr`, T5).
 * The Nostr transport only supports `nsec`-based logins — a NIP-07
 * (browser-extension) signer surfaces `status: "unavailable"` instead of a
 * socket, since NIP-44/NIP-59 need raw private-key bytes NIP-07 never
 * exposes.
 *
 * Recent messages are also read from and written through to a per-user
 * IndexedDB cache (`chatCache.ts`), so a conversation paints instantly from
 * disk on open/reload instead of waiting on the socket to connect and
 * replay history.
 *
 * History pagination (`loadOlder`) and mark-as-read go through the REST API and
 * are handled by the consuming component, which holds the conversation id.
 */
export function useChat(peerNpub: string | null, peerUserId: string | number | null = null) {
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [status, setStatus] = useState<ChatStatus>("idle");
	const [error, setError] = useState<string | null>(null);
	const socketRef = useRef<ChatSocket | NostrDmSocket | MlsChatSocket | null>(null);
	const peerUserIdRef = useRef(peerUserId);
	const peerPubkeyHexRef = useRef<string | null>(null);
	const nextTempIdRef = useRef(-1);
	const timeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
	const messagesRef = useRef<ChatMessage[]>(messages);

	useEffect(() => {
		peerUserIdRef.current = peerUserId;
	}, [peerUserId]);

	useEffect(() => {
		messagesRef.current = messages;
	}, [messages]);

	const clearTimeoutFor = useCallback((clientId: string) => {
		const timer = timeoutsRef.current.get(clientId);
		if (timer) {
			clearTimeout(timer);
			timeoutsRef.current.delete(clientId);
		}
	}, []);

	const markFailed = useCallback((clientId: string) => {
		timeoutsRef.current.delete(clientId);
		setMessages((prev) =>
			prev.map((m) => (m.clientId === clientId && m.status === "sending" ? { ...m, status: "failed" } : m)),
		);
	}, []);

	const scheduleTimeout = useCallback(
		(clientId: string) => {
			const timer = setTimeout(() => markFailed(clientId), SEND_TIMEOUT_MS);
			timeoutsRef.current.set(clientId, timer);
		},
		[markFailed],
	);

	const mergeMessage = useCallback((incoming: ChatMessage) => {
		setMessages((prev) => {
			if (prev.some((m) => m.id === incoming.id && m.status === undefined)) {
				return prev;
			}

			const isMine =
				usesNostrIdentity()
					? incoming.sender_user_id !== peerPubkeyHexRef.current
					: peerUserIdRef.current !== null
						? incoming.sender_user_id !== peerUserIdRef.current
						: true;

			let next = prev;
			if (isMine) {
				// Match on body AND the first attachment's plaintext hash, not body alone: an
				// attachment-only message has an empty body, so two in-flight attachment sends
				// would otherwise collide on the first one to echo back. Text-only messages have
				// no attachments on either side, so this reduces to the old body-only check for them.
				const candidateIdx = prev.findIndex(
					(m) =>
						m.status === "sending" &&
						m.body === incoming.body &&
						m.attachments?.[0]?.plaintextSha256 === incoming.attachments?.[0]?.plaintextSha256,
				);
				if (candidateIdx !== -1) {
					const candidate = prev[candidateIdx];
					if (candidate.clientId) {
						clearTimeoutFor(candidate.clientId);
					}
					next = prev.filter((_, i) => i !== candidateIdx);
				}
			}

			if (next.some((m) => m.id === incoming.id)) {
				return next;
			}
			return sortMessages([...next, incoming]);
		});
	}, [clearTimeoutFor]);

	const retryMessage = useCallback((clientId: string) => {
		const target = messagesRef.current.find((m) => m.clientId === clientId && m.status === "failed");
		if (!target) {
			return false;
		}

		setMessages((prev) =>
			prev.map((m) =>
				m.clientId === clientId ? { ...m, status: "sending", created_at: new Date().toISOString() } : m,
			),
		);
		clearTimeoutFor(clientId);
		scheduleTimeout(clientId);

		const ok = socketRef.current?.send(target.body, target.attachments) ?? false;
		if (!ok) {
			markFailed(clientId);
		}
		return true;
	}, [clearTimeoutFor, scheduleTimeout, markFailed]);

	const retryAllFailed = useCallback(() => {
		messagesRef.current.filter((m) => m.status === "failed").forEach((m) => {
			if (m.clientId) {
				retryMessage(m.clientId);
			}
		});
	}, [retryMessage]);

	useEffect(() => {
		// Reset and tear down whenever the target conversation changes.
		const timeouts = timeoutsRef.current;
		let cancelled = false;
		setMessages([]);
		setError(null);
		timeouts.forEach((timer) => clearTimeout(timer));
		timeouts.clear();

		if (!peerNpub) {
			setStatus("idle");
			socketRef.current?.close();
			socketRef.current = null;
			return;
		}

		peerPubkeyHexRef.current = convertToHex(peerNpub);

		if (usesNostrIdentity()) {
			// NIP-17/MLS do their crypto client-side and need the raw private key
			// (nsec). Neither a NIP-07 signer (never exposes it) nor an account
			// with no locally-stored nsec (e.g. logged in via extension, or a
			// stale account-info blob) can drive them — surface a clear
			// "unavailable" state instead of constructing a socket that would
			// silently hang at "connecting" forever.
			const accountInfo = getNamespacedAccountInfo();
			if (accountInfo.signerType === "nip-07" || !accountInfo.nsec) {
				setStatus("unavailable");
				socketRef.current?.close();
				socketRef.current = null;
				return;
			}
		}

		if (CHAT_TRANSPORT === "mls" && !isMlsSupported()) {
			// MLS chat needs WebAssembly (mdk-core); surface a clean "unavailable"
			// state on browsers/WebViews without it instead of crashing on setup.
			setStatus("unavailable");
			socketRef.current?.close();
			socketRef.current = null;
			return;
		}

		// Paint from the local cache immediately, ahead of the socket opening and
		// replaying history — only if real history hasn't already arrived first.
		const npub = useTokenState.getState().npub;
		if (npub) {
			getCachedMessages(npub, peerNpub).then((cached) => {
				if (cancelled || cached.length === 0) {
					return;
				}
				setMessages((prev) => (prev.length === 0 ? cached : prev));
			});
		}

		setStatus("connecting");
		const handlers: ChatSocketHandlers = {
			onOpen: () => setStatus("open"),
			onClose: () => setStatus("closed"),
			onHistory: (history) => {
				setMessages((prev) => sortMessages([...history, ...prev.filter((m) => m.status)]));
				if (npub) {
					void putCachedMessages(npub, peerNpub, history);
				}
			},
			onMessage: (msg) => {
				mergeMessage(msg);
				if (npub) {
					void putCachedMessages(npub, peerNpub, [msg]);
				}
			},
			onError: (code) => {
				setError(code);
				if (code !== "NO_TOKEN") {
					setMessages((prev) => {
						const idx = prev.findIndex((m) => m.status === "sending");
						if (idx === -1) {
							return prev;
						}
						const clientId = prev[idx].clientId;
						if (clientId) {
							clearTimeoutFor(clientId);
						}
						return prev.map((m, i) => (i === idx ? { ...m, status: "failed" } : m));
					});
				}
			},
			// Nostr-only: fires on a disconnect->reconnect transition. Reuses the
			// existing retry/reconciliation path instead of a dedicated send
			// queue — see T3 plan for why.
			onReconnected: () => retryAllFailed(),
		};
		const socket =
			CHAT_TRANSPORT === "mls"
				? new MlsChatSocket(peerNpub, handlers)
				: CHAT_TRANSPORT === "nostr"
					? new NostrDmSocket(peerNpub, handlers)
					: new ChatSocket(peerNpub, handlers);
		socketRef.current = socket;

		return () => {
			cancelled = true;
			socket.close();
			socketRef.current = null;
			timeouts.forEach((timer) => clearTimeout(timer));
			timeouts.clear();
		};
	}, [peerNpub, mergeMessage, clearTimeoutFor, retryAllFailed]);

	const sendMessage = useCallback((body: string, attachments?: ChatAttachment[]) => {
		const text = body.trim();
		if (!text && !attachments?.length) {
			return false;
		}

		const clientId = crypto.randomUUID();
		const optimistic: ChatMessage = {
			id: nextTempIdRef.current--,
			conversation_id: -1,
			sender_user_id: OPTIMISTIC_SENDER_ID,
			body: text,
			created_at: new Date().toISOString(),
			status: "sending",
			clientId,
			...(attachments?.length ? { attachments } : {}),
		};

		setMessages((prev) => sortMessages([...prev, optimistic]));
		scheduleTimeout(clientId);

		const ok = socketRef.current?.send(text, attachments) ?? false;
		if (!ok) {
			markFailed(clientId);
		}
		return true;
	}, [scheduleTimeout, markFailed]);

	const resolvedPeerId: string | number | null =
		usesNostrIdentity() ? (peerNpub ? convertToHex(peerNpub) : null) : peerUserId;

	/**
	 * Encrypts a file against the active MLS group for upload (AD-101 M4). Only meaningful on
	 * the MLS transport -- the WebSocket/NIP-17 transports don't do encrypted attachments, so
	 * this rejects on them rather than silently no-op'ing (a caller that reaches this without
	 * checking the transport has a bug worth surfacing, not hiding).
	 */
	const prepareAttachment = useCallback(
		(bytes: Uint8Array, mime: string, filename: string, maxSizeBytes: number) => {
			const socket = socketRef.current;
			if (!(socket instanceof MlsChatSocket)) {
				return Promise.reject(new Error("Attachments require the MLS chat transport"));
			}
			return socket.encryptForUpload(bytes, mime, filename, maxSizeBytes);
		},
		[],
	);

	/** Decrypts a downloaded Blossom blob against the active MLS group (AD-101 M4). */
	const decryptAttachment = useCallback((imetaTagJson: string, ciphertext: Uint8Array) => {
		const socket = socketRef.current;
		if (!(socket instanceof MlsChatSocket)) {
			return Promise.reject(new Error("Attachments require the MLS chat transport"));
		}
		return socket.decryptDownload(imetaTagJson, ciphertext);
	}, []);

	return {
		messages,
		status,
		error,
		sendMessage,
		retryMessage,
		resolvedPeerId,
		prepareAttachment,
		decryptAttachment,
	};
}
