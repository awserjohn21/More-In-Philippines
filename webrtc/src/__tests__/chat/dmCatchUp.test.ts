// Background catch-up: runs a conversation's own chat logic (find the right room, build one,
// follow the other person, re-send what got stuck) for a chat that isn't on screen, so messages
// flow after a logout or on a new device without anyone opening that chat first. After a logout
// every conversation needs one, so they run several at a time and each ends once it's done.
jest.mock("../../components/Utils/mlsChatSocket", () => ({ MlsChatSocket: jest.fn() }));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	convertToHex: (npub: string) => npub.replace("npub", "hex"),
}));

import {
	CATCH_UP_CONCURRENCY,
	CATCH_UP_MS,
	CATCH_UP_SETTLE_MS,
	createDmCatchUp,
} from "../../components/Chat/dmCatchUp";
import { markChatOpen } from "../../components/Chat/openChats";
import type { ChatMessage, ChatSocketHandlers } from "../../components/Utils/chatSocket";

type FakeSocket = { npub: string; handlers: ChatSocketHandlers; close: jest.Mock };

let sockets: FakeSocket[];
const createSocket = (npub: string, handlers: ChatSocketHandlers) => {
	const socket = { npub, handlers, close: jest.fn() };
	sockets.push(socket);
	return socket;
};
const started = () => sockets.map((x) => x.npub);
const peers = (n: number) => Array.from({ length: n }, (_, i) => `npub${i + 1}`);

beforeEach(() => {
	sockets = [];
	jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test(`catches up to ${CATCH_UP_CONCURRENCY} conversations at once, and the next starts when one ends`, () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	peers(CATCH_UP_CONCURRENCY + 1).forEach((npub) => catchUp.enqueue(npub));
	expect(started()).toEqual(peers(CATCH_UP_CONCURRENCY));

	sockets[0].handlers.onRecovered?.();
	jest.advanceTimersByTime(CATCH_UP_SETTLE_MS);
	expect(sockets[0].close).toHaveBeenCalledTimes(1);
	expect(started()).toEqual(peers(CATCH_UP_CONCURRENCY + 1));
	catchUp.stop();
});

test("a catch-up ends shortly after it has finished sending again, not at the time limit", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	catchUp.enqueue("npubA");
	sockets[0].handlers.onRecovered?.();

	jest.advanceTimersByTime(CATCH_UP_SETTLE_MS - 1);
	expect(sockets[0].close).not.toHaveBeenCalled();
	jest.advanceTimersByTime(1);
	expect(sockets[0].close).toHaveBeenCalledTimes(1);
	catchUp.stop();
});

test("a catch-up that connected but is still sending a file again is not closed yet", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	catchUp.enqueue("npubA");
	sockets[0].handlers.onOpen?.();
	jest.advanceTimersByTime(CATCH_UP_SETTLE_MS);
	expect(sockets[0].close).not.toHaveBeenCalled();

	sockets[0].handlers.onRecovered?.();
	jest.advanceTimersByTime(CATCH_UP_SETTLE_MS);
	expect(sockets[0].close).toHaveBeenCalledTimes(1);
	catchUp.stop();
});

test("a catch-up that never connects is closed at the time limit", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	catchUp.enqueue("npubA");
	jest.advanceTimersByTime(CATCH_UP_MS - 1);
	expect(sockets[0].close).not.toHaveBeenCalled();
	jest.advanceTimersByTime(1);
	expect(sockets[0].close).toHaveBeenCalledTimes(1);
	catchUp.stop();
});

test("a conversation with new activity jumps to the front of the queue", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	peers(CATCH_UP_CONCURRENCY + 2).forEach((npub) => catchUp.enqueue(npub));
	catchUp.enqueue("npubUrgent", { urgent: true });

	sockets[0].handlers.onRecovered?.();
	jest.advanceTimersByTime(CATCH_UP_SETTLE_MS);
	expect(started()[CATCH_UP_CONCURRENCY]).toBe("npubUrgent");
	catchUp.stop();
});

test("a conversation already queued moves to the front when it becomes urgent", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	const all = peers(CATCH_UP_CONCURRENCY + 3);
	all.forEach((npub) => catchUp.enqueue(npub));
	const last = all[all.length - 1];
	catchUp.enqueue(last, { urgent: true });

	sockets[0].handlers.onRecovered?.();
	jest.advanceTimersByTime(CATCH_UP_SETTLE_MS);
	expect(started()[CATCH_UP_CONCURRENCY]).toBe(last);
	expect(started().filter((npub) => npub === last)).toHaveLength(1);
	catchUp.stop();
});

test("the same conversation queued twice is caught up once", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	catchUp.enqueue("npubA");
	catchUp.enqueue("npubA");
	catchUp.enqueue("npubA", { urgent: true });
	expect(started()).toEqual(["npubA"]);
	catchUp.stop();
});

test("a chat that is on screen is skipped, since the open chat already handles it", () => {
	const unmark = markChatOpen("hexA");
	try {
		const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
		catchUp.enqueue("npubA");
		catchUp.enqueue("npubB");
		expect(started()).toEqual(["npubB"]);
		catchUp.stop();
	} finally {
		unmark();
	}
});

test("messages that arrive during catch-up are passed on with who they're from", () => {
	const onMessage = jest.fn();
	const catchUp = createDmCatchUp({ onMessage, createSocket });
	catchUp.enqueue("npubA");
	const message = { id: "m1", body: "hi" } as unknown as ChatMessage;
	sockets[0].handlers.onMessage?.(message);
	expect(onMessage).toHaveBeenCalledWith("npubA", message);
	catchUp.stop();
});

test("stopping closes every running catch-up and drops the queue", () => {
	const catchUp = createDmCatchUp({ onMessage: jest.fn(), createSocket });
	peers(CATCH_UP_CONCURRENCY + 2).forEach((npub) => catchUp.enqueue(npub));
	catchUp.stop();
	sockets.forEach((socket) => expect(socket.close).toHaveBeenCalledTimes(1));
	jest.advanceTimersByTime(CATCH_UP_MS * 2);
	expect(sockets).toHaveLength(CATCH_UP_CONCURRENCY);
});
