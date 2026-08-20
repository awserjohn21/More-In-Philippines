/**
 * roomMlsManager tests — the pairwise MLS fan-out manager for video-room
 * chat. `MlsChatSocket` is mocked so these tests control exactly what each
 * simulated pairwise line delivers, and assert: the 4-line cap (5-participant
 * room), that closing one line doesn't disturb others, that messages from
 * several lines merge into one ordered/tagged conversation, that sending
 * fans out to every open line, and that one's own message (sent once, echoed
 * back once per line) is deduped into a single displayed entry.
 */
jest.mock("../../components/Utils/mlsChatSocket", () => ({
	MlsChatSocket: jest.fn(),
}));

import { RoomMlsManager } from "../../components/Utils/roomMlsManager";
import { MlsChatSocket } from "../../components/Utils/mlsChatSocket";
import type { ChatSocketHandlers, ChatMessage } from "../../components/Utils/chatSocket";

interface FakeSocketHandle {
	handlers: ChatSocketHandlers;
	send: jest.Mock;
	close: jest.Mock;
}

let sockets: Map<string, FakeSocketHandle>;

const msg = (over: Partial<ChatMessage> & Pick<ChatMessage, "id" | "sender_user_id" | "body">): ChatMessage => ({
	conversation_id: -1,
	created_at: new Date().toISOString(),
	...over,
});

beforeEach(() => {
	jest.clearAllMocks();
	sockets = new Map();
	(MlsChatSocket as jest.Mock).mockImplementation((peerNpub: string, handlers: ChatSocketHandlers) => {
		const handle: FakeSocketHandle = { handlers, send: jest.fn(() => true), close: jest.fn() };
		sockets.set(peerNpub, handle);
		return handle;
	});
});

test("opens one line per peer and refuses past the 4-line cap (5-participant room)", () => {
	const manager = new RoomMlsManager({ onMessagesChanged: jest.fn(), onStatusChanged: jest.fn() });
	["npub1", "npub2", "npub3", "npub4"].forEach((n) => manager.openLine(n));
	expect(MlsChatSocket).toHaveBeenCalledTimes(4);

	manager.openLine("npub5");
	expect(MlsChatSocket).toHaveBeenCalledTimes(4); // refused, not opened
});

test("opens every room line with resumeExisting: false — a rejoin must never resume a prior conversation with the same peer", () => {
	const manager = new RoomMlsManager({ onMessagesChanged: jest.fn(), onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	expect(MlsChatSocket).toHaveBeenCalledWith("npubA", expect.any(Object), { resumeExisting: false });
});

test("opening the same peer twice reuses the existing line instead of duplicating it", () => {
	const manager = new RoomMlsManager({ onMessagesChanged: jest.fn(), onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	manager.openLine("npubA");
	expect(MlsChatSocket).toHaveBeenCalledTimes(1);
});

test("closing a line tears down the connection but keeps its messages visible (this device's own record)", () => {
	// A peer leaving shouldn't erase what they already said from the view of
	// whoever's device stayed running (typically the room's host) — only a
	// REJOINING peer's own device (which reloaded from scratch) actually
	// starts fresh; see the archivedMessages tests below for that side.
	const onMessagesChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged, onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	manager.openLine("npubB");

	sockets.get("npubA")!.handlers.onHistory?.([msg({ id: "a1", sender_user_id: "hexA", body: "from A" })]);
	sockets.get("npubB")!.handlers.onHistory?.([msg({ id: "b1", sender_user_id: "hexB", body: "from B" })]);

	manager.closeLine("npubA");

	expect(sockets.get("npubA")!.close).toHaveBeenCalled();
	const last = onMessagesChanged.mock.calls.at(-1)?.[0] as ChatMessage[];
	expect(last.map((m) => m.body).sort()).toEqual(["from A", "from B"]);
});

test("a peer's messages survive them leaving and rejoining, accumulating across multiple cycles", () => {
	const onMessagesChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged, onStatusChanged: jest.fn() });

	manager.openLine("npubA");
	sockets.get("npubA")!.handlers.onHistory?.([msg({ id: "a1", sender_user_id: "hexA", body: "first visit" })]);
	manager.closeLine("npubA");

	manager.openLine("npubA"); // rejoins — a fresh MlsChatSocket, but the archive persists
	sockets.get("npubA")!.handlers.onHistory?.([msg({ id: "a2", sender_user_id: "hexA", body: "second visit" })]);
	manager.closeLine("npubA");

	const last = onMessagesChanged.mock.calls.at(-1)?.[0] as ChatMessage[];
	expect(last.map((m) => m.body)).toEqual(["first visit", "second visit"]);
});

test("merges messages from multiple lines in creation order, each tagged with its source line", () => {
	const onMessagesChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged, onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	manager.openLine("npubB");

	sockets.get("npubA")!.handlers.onMessage?.(
		msg({ id: "a1", sender_user_id: "hexA", body: "from A", created_at: new Date(1000).toISOString() }),
	);
	sockets.get("npubB")!.handlers.onMessage?.(
		msg({ id: "b1", sender_user_id: "hexB", body: "from B", created_at: new Date(2000).toISOString() }),
	);

	const last = onMessagesChanged.mock.calls.at(-1)?.[0] as (ChatMessage & { sourceNpub: string })[];
	expect(last.map((m) => m.body)).toEqual(["from A", "from B"]);
	expect(last[0].sourceNpub).toBe("npubA");
	expect(last[1].sourceNpub).toBe("npubB");
});

test("sendMessage fans out to every open line and shows exactly one optimistic entry, not one per line", () => {
	const onMessagesChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged, onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	manager.openLine("npubB");

	const ok = manager.sendMessage("hello room");

	expect(ok).toBe(true);
	expect(sockets.get("npubA")!.send).toHaveBeenCalledWith("hello room");
	expect(sockets.get("npubB")!.send).toHaveBeenCalledWith("hello room");
	const afterSend = onMessagesChanged.mock.calls.at(-1)?.[0] as ChatMessage[];
	expect(afterSend).toHaveLength(1);
	expect(afterSend[0].status).toBe("sending");
});

test("reconciles the optimistic entry on the first echo, and drops a second line's echo of the same text", () => {
	const onMessagesChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged, onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	manager.openLine("npubB");
	manager.sendMessage("hello room");

	sockets.get("npubA")!.handlers.onMessage?.(msg({ id: "echoA", sender_user_id: "own", body: "hello room" }));
	let messages = onMessagesChanged.mock.calls.at(-1)?.[0] as ChatMessage[];
	expect(messages).toHaveLength(1);
	expect(messages[0].status).toBeUndefined(); // reconciled — no longer the optimistic entry

	sockets.get("npubB")!.handlers.onMessage?.(msg({ id: "echoB", sender_user_id: "own", body: "hello room" }));
	messages = onMessagesChanged.mock.calls.at(-1)?.[0] as ChatMessage[];
	expect(messages).toHaveLength(1); // the second line's echo of the same utterance is suppressed
});

test("reports per-line status and updates it through open -> connected -> closed", () => {
	const onStatusChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged: jest.fn(), onStatusChanged });
	manager.openLine("npubA");
	expect(onStatusChanged.mock.calls.at(-1)?.[0].get("npubA")).toBe("connecting");

	sockets.get("npubA")!.handlers.onOpen?.();
	expect(onStatusChanged.mock.calls.at(-1)?.[0].get("npubA")).toBe("open");

	manager.closeLine("npubA");
	expect(onStatusChanged.mock.calls.at(-1)?.[0].has("npubA")).toBe(false);
});

test("closeAll tears down every open line", () => {
	const manager = new RoomMlsManager({ onMessagesChanged: jest.fn(), onStatusChanged: jest.fn() });
	manager.openLine("npubA");
	manager.openLine("npubB");
	manager.closeAll();
	expect(sockets.get("npubA")!.close).toHaveBeenCalled();
	expect(sockets.get("npubB")!.close).toHaveBeenCalled();
});

test("sendMessage with no open lines still shows the message locally, immediately (not stuck pending)", () => {
	// Being alone in the room isn't a send failure — there's simply no one to
	// deliver to yet, so the message shows the same way the old Yjs chat
	// always showed your own messages: right away, not queued forever.
	const onMessagesChanged = jest.fn();
	const manager = new RoomMlsManager({ onMessagesChanged, onStatusChanged: jest.fn() });
	const ok = manager.sendMessage("hello");
	expect(ok).toBe(true);
	const last = onMessagesChanged.mock.calls.at(-1)?.[0] as ChatMessage[];
	expect(last).toHaveLength(1);
	expect(last[0].body).toBe("hello");
	expect(last[0].status).toBeUndefined(); // shown as sent, not left "sending" forever
});
