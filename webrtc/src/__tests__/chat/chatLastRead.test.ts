import "fake-indexeddb/auto";

// Same shim as chatCache.test.ts — chatLastRead.ts pulls in chatCache.ts (see that file's own
// comment for why this is needed).
jest.mock("../../config/api", () => ({ CHAT_WS_URL: "wss://test.invalid", CHAT_TRANSPORT: "websocket" }));

import {
	clearLastReadCache,
	computeCacheUnreadCounts,
	getLastReadByPeer,
	markPeerReadAt,
	unreadCountsFromActivity,
} from "../../components/Utils/chatLastRead";
import { putCachedMessages } from "../../components/Utils/chatCache";
import type { ChatMessage } from "../../components/Utils/chatSocket";

const msg = (id: number, senderUserId: number, createdAt: string): ChatMessage => ({
	id,
	conversation_id: 1,
	sender_user_id: senderUserId,
	body: `msg-${id}`,
	created_at: createdAt,
});

beforeEach(() => {
	localStorage.clear();
});

describe("chatLastRead", () => {
	it("returns an empty map for an account with no marker set", () => {
		expect(getLastReadByPeer("npub-never-read").size).toBe(0);
	});

	it("records and reads back a per-peer marker", () => {
		markPeerReadAt("npubA", "npubPeer1", "2026-01-01T00:00:00.000Z");
		markPeerReadAt("npubA", "npubPeer2", "2026-01-02T00:00:00.000Z");

		const map = getLastReadByPeer("npubA");
		expect(map.get("npubPeer1")).toBe("2026-01-01T00:00:00.000Z");
		expect(map.get("npubPeer2")).toBe("2026-01-02T00:00:00.000Z");
	});

	it("never rewinds an existing marker to an older timestamp", () => {
		markPeerReadAt("npubB", "npubPeer", "2026-01-05T00:00:00.000Z");
		markPeerReadAt("npubB", "npubPeer", "2026-01-01T00:00:00.000Z");

		expect(getLastReadByPeer("npubB").get("npubPeer")).toBe("2026-01-05T00:00:00.000Z");
	});

	it("advances an existing marker to a newer timestamp", () => {
		markPeerReadAt("npubC", "npubPeer", "2026-01-01T00:00:00.000Z");
		markPeerReadAt("npubC", "npubPeer", "2026-01-05T00:00:00.000Z");

		expect(getLastReadByPeer("npubC").get("npubPeer")).toBe("2026-01-05T00:00:00.000Z");
	});

	it("isolates markers between accounts", () => {
		markPeerReadAt("npubD1", "npubPeer", "2026-01-01T00:00:00.000Z");
		markPeerReadAt("npubD2", "npubPeer", "2026-01-02T00:00:00.000Z");

		expect(getLastReadByPeer("npubD1").get("npubPeer")).toBe("2026-01-01T00:00:00.000Z");
		expect(getLastReadByPeer("npubD2").get("npubPeer")).toBe("2026-01-02T00:00:00.000Z");
	});

	it("clearLastReadCache wipes only that account's markers", () => {
		markPeerReadAt("npubE1", "npubPeer", "2026-01-01T00:00:00.000Z");
		markPeerReadAt("npubE2", "npubPeer", "2026-01-01T00:00:00.000Z");

		clearLastReadCache("npubE1");

		expect(getLastReadByPeer("npubE1").size).toBe(0);
		expect(getLastReadByPeer("npubE2").size).toBe(1);
	});

	describe("unreadCountsFromActivity", () => {
		it("computes per-conversation unread counts from a pre-fetched activity map", () => {
			const activity = new Map([
				[
					"npubPeer",
					{
						latest: { createdAt: "2026-01-03T00:00:00.000Z", body: "hi", senderUserId: 7 },
						messages: [
							{ createdAt: "2026-01-01T00:00:00.000Z", senderUserId: 7 },
							{ createdAt: "2026-01-03T00:00:00.000Z", senderUserId: 7 },
						],
					},
				],
			]);
			const lastReadByPeer = new Map([["npubPeer", "2026-01-02T00:00:00.000Z"]]);

			const counts = unreadCountsFromActivity(activity, lastReadByPeer, [
				{ peerNpub: "npubPeer", peerUserId: 7 },
			]);
			expect(counts.get("npubPeer")).toBe(1);
		});

		it("skips conversations with no cached activity", () => {
			const counts = unreadCountsFromActivity(new Map(), new Map(), [
				{ peerNpub: "npubNever", peerUserId: 1 },
			]);
			expect(counts.has("npubNever")).toBe(false);
		});
	});

	describe("computeCacheUnreadCounts", () => {
		it("scans the cache and applies the last-read marker in one pass", async () => {
			await putCachedMessages("npubF", "npubPeer", [
				msg(1, 7, "2026-01-01T00:00:00.000Z"),
				msg(2, 7, "2026-01-03T00:00:00.000Z"),
			]);
			markPeerReadAt("npubF", "npubPeer", "2026-01-02T00:00:00.000Z");

			const counts = await computeCacheUnreadCounts("npubF", [{ peerNpub: "npubPeer", peerUserId: 7 }]);
			expect(counts.get("npubPeer")).toBe(1);
		});

		it("returns an empty map when nothing is cached", async () => {
			const counts = await computeCacheUnreadCounts("npubG-never-cached", [
				{ peerNpub: "npubPeer", peerUserId: 7 },
			]);
			expect(counts.size).toBe(0);
		});
	});
});
