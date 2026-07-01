import { useCallback, useEffect, useRef, useState } from "react";
import { ChatSocket, type ChatMessage } from "../components/Utils/chatSocket";
import { getCachedMessages, putCachedMessages } from "../components/Utils/chatCache";
import { useTokenState } from "../components/States/AuthStates";

export type ChatStatus = "idle" | "connecting" | "open" | "closed";

const SEND_TIMEOUT_MS = 9_000;
/** Sentinel attribution for optimistic entries: real Postgres serial ids are always positive. */
const OPTIMISTIC_SENDER_ID = -1;

const sortMessages = (list: ChatMessage[]) => {
	const next = [...list];
	next.sort((a, b) => {
		const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
		return t !== 0 ? t : a.id - b.id;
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
 * Pass `peerUserId` (the other party's numeric id) so attribution and
 * reconciliation can tell "mine" apart from "theirs"; omit it only if the
 * caller doesn't have it yet (attribution then falls back to "assume mine").
 *
 * Recent messages are also read from and written through to a per-user
 * IndexedDB cache (`chatCache.ts`), so a conversation paints instantly from
 * disk on open/reload instead of waiting on the socket to connect and
 * replay history.
 *
 * History pagination (`loadOlder`) and mark-as-read go through the REST API and
 * are handled by the consuming component, which holds the conversation id.
 */
export function useChat(peerNpub: string | null, peerUserId: number | null = null) {
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [status, setStatus] = useState<ChatStatus>("idle");
	const [error, setError] = useState<string | null>(null);
	const socketRef = useRef<ChatSocket | null>(null);
	const peerUserIdRef = useRef(peerUserId);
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
				peerUserIdRef.current !== null ? incoming.sender_user_id !== peerUserIdRef.current : true;

			let next = prev;
			if (isMine) {
				const candidateIdx = prev.findIndex((m) => m.status === "sending" && m.body === incoming.body);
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
		const socket = new ChatSocket(peerNpub, {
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
		});
		socketRef.current = socket;

		return () => {
			cancelled = true;
			socket.close();
			socketRef.current = null;
			timeouts.forEach((timer) => clearTimeout(timer));
			timeouts.clear();
		};
	}, [peerNpub, mergeMessage, clearTimeoutFor]);

	const sendMessage = useCallback((body: string) => {
		const text = body.trim();
		if (!text) {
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
		};

		setMessages((prev) => sortMessages([...prev, optimistic]));
		scheduleTimeout(clientId);

		const ok = socketRef.current?.send(text) ?? false;
		if (!ok) {
			markFailed(clientId);
		}
		return true;
	}, [scheduleTimeout, markFailed]);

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

		const ok = socketRef.current?.send(target.body) ?? false;
		if (!ok) {
			markFailed(clientId);
		}
		return true;
	}, [clearTimeoutFor, scheduleTimeout, markFailed]);

	return { messages, status, error, sendMessage, retryMessage };
}
