import { useCallback, useEffect, useRef, useState } from "react";
import { ChatSocket, type ChatMessage } from "../components/Utils/chatSocket";

export type ChatStatus = "idle" | "connecting" | "open" | "closed";

/**
 * Drives a single 1:1 conversation over the encrypted chat WebSocket.
 *
 * Opens a {@link ChatSocket} for `peerNpub`, replays history on connect, merges
 * live messages (deduped by id, kept oldest-first), and exposes a `sendMessage`
 * action. Closing/reopening is handled automatically when `peerNpub` changes.
 * Pass `null` to keep the hook idle (no socket).
 *
 * History pagination (`loadOlder`) and mark-as-read go through the REST API and
 * are handled by the consuming component, which holds the conversation id.
 */
export function useChat(peerNpub: string | null) {
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [status, setStatus] = useState<ChatStatus>("idle");
	const [error, setError] = useState<string | null>(null);
	const socketRef = useRef<ChatSocket | null>(null);

	const mergeMessage = useCallback((incoming: ChatMessage) => {
		setMessages((prev) => {
			if (prev.some((m) => m.id === incoming.id)) {
				return prev;
			}
			const next = [...prev, incoming];
			next.sort((a, b) => {
				const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
				return t !== 0 ? t : a.id - b.id;
			});
			return next;
		});
	}, []);

	useEffect(() => {
		// Reset and tear down whenever the target conversation changes.
		setMessages([]);
		setError(null);

		if (!peerNpub) {
			setStatus("idle");
			socketRef.current?.close();
			socketRef.current = null;
			return;
		}

		setStatus("connecting");
		const socket = new ChatSocket(peerNpub, {
			onOpen: () => setStatus("open"),
			onClose: () => setStatus("closed"),
			onHistory: (history) => setMessages(history),
			onMessage: (msg) => mergeMessage(msg),
			onError: (code) => setError(code),
		});
		socketRef.current = socket;

		return () => {
			socket.close();
			socketRef.current = null;
		};
	}, [peerNpub, mergeMessage]);

	const sendMessage = useCallback((body: string) => {
		return socketRef.current?.send(body) ?? false;
	}, []);

	return { messages, status, error, sendMessage };
}
