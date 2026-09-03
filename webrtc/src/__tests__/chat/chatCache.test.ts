import "fake-indexeddb/auto";

// chatCache.ts imports idCompare (a real value, not just types) from chatSocket.ts, which in
// turn imports config/api.ts — that file uses Vite's `import.meta.env`, ESM-only syntax
// ts-jest's default CJS transform can't parse. Shimmed here rather than reworking the
// transform pipeline; nothing in this file needs real env values.
jest.mock("../../config/api", () => ({ CHAT_WS_URL: "wss://test.invalid", CHAT_TRANSPORT: "websocket" }));

import {
	clearChatCache,
	getCachedMessages,
	getLatestCachedMessageAtByPeer,
	putCachedMessages,
} from "../../components/Utils/chatCache";
import type { ChatMessage } from "../../components/Utils/chatSocket";

const msg = (id: number, body: string, createdAt: string): ChatMessage => ({
	id,
	conversation_id: 1,
	sender_user_id: 7,
	body,
	created_at: createdAt,
});

describe("chatCache", () => {
	it("round-trips messages for a given user + peer", async () => {
		await putCachedMessages("npubA", "npubPeer", [
			msg(1, "hi", "2026-01-01T00:00:00.000Z"),
			msg(2, "there", "2026-01-01T00:01:00.000Z"),
		]);

		const cached = await getCachedMessages("npubA", "npubPeer");
		expect(cached.map((m) => m.body)).toEqual(["hi", "there"]);
	});

	it("upserts by id instead of duplicating", async () => {
		await putCachedMessages("npubB", "npubPeer", [msg(1, "original", "2026-01-01T00:00:00.000Z")]);
		await putCachedMessages("npubB", "npubPeer", [msg(1, "edited", "2026-01-01T00:00:00.000Z")]);

		const cached = await getCachedMessages("npubB", "npubPeer");
		expect(cached).toHaveLength(1);
		expect(cached[0].body).toBe("edited");
	});

	it("isolates cache between different users", async () => {
		await putCachedMessages("npubC1", "npubPeer", [msg(1, "from C1", "2026-01-01T00:00:00.000Z")]);
		await putCachedMessages("npubC2", "npubPeer", [msg(1, "from C2", "2026-01-01T00:00:00.000Z")]);

		expect((await getCachedMessages("npubC1", "npubPeer")).map((m) => m.body)).toEqual(["from C1"]);
		expect((await getCachedMessages("npubC2", "npubPeer")).map((m) => m.body)).toEqual(["from C2"]);
	});

	it("trims to the retention cap, keeping the newest messages", async () => {
		const messages = Array.from({ length: 205 }, (_, i) =>
			msg(i + 1, `msg-${i + 1}`, new Date(2026, 0, 1, 0, i).toISOString()),
		);
		await putCachedMessages("npubD", "npubPeer", messages);

		const cached = await getCachedMessages("npubD", "npubPeer");
		expect(cached).toHaveLength(200);
		expect(cached[0].body).toBe("msg-6"); // oldest 5 (ids 1-5) trimmed
		expect(cached[cached.length - 1].body).toBe("msg-205");
	});

	it("clearChatCache wipes only that user's data", async () => {
		await putCachedMessages("npubE1", "npubPeer", [msg(1, "keep me gone", "2026-01-01T00:00:00.000Z")]);
		await putCachedMessages("npubE2", "npubPeer", [msg(1, "keep me", "2026-01-01T00:00:00.000Z")]);

		await clearChatCache("npubE1");

		expect(await getCachedMessages("npubE1", "npubPeer")).toEqual([]);
		expect((await getCachedMessages("npubE2", "npubPeer")).map((m) => m.body)).toEqual(["keep me"]);
	});

	// getLatestCachedMessageAtByPeer backs the conversation-list stale-date fix (AD-101 Phase 6
	// §8): under the MLS transport no message reaches the backend, so this cache is the only
	// place the true last-message time per peer exists.
	describe("getLatestCachedMessageAtByPeer", () => {
		it("returns the max created_at per peer, across multiple peers in one account", async () => {
			await putCachedMessages("npubF", "npubPeer1", [
				msg(1, "older", "2026-01-01T00:00:00.000Z"),
				msg(2, "newer", "2026-01-03T00:00:00.000Z"),
			]);
			await putCachedMessages("npubF", "npubPeer2", [msg(1, "peer2 only", "2026-01-02T00:00:00.000Z")]);

			const latest = await getLatestCachedMessageAtByPeer("npubF");
			expect(latest.get("npubPeer1")).toBe("2026-01-03T00:00:00.000Z");
			expect(latest.get("npubPeer2")).toBe("2026-01-02T00:00:00.000Z");
			expect(latest.size).toBe(2);
		});

		it("returns an empty map for an account with no cached messages", async () => {
			const latest = await getLatestCachedMessageAtByPeer("npubG-never-cached");
			expect(latest.size).toBe(0);
		});

		it("does not mix another account's cache into the result", async () => {
			await putCachedMessages("npubH1", "npubPeer", [msg(1, "h1", "2026-01-01T00:00:00.000Z")]);
			await putCachedMessages("npubH2", "npubPeer", [msg(1, "h2", "2026-01-05T00:00:00.000Z")]);

			const latest = await getLatestCachedMessageAtByPeer("npubH1");
			expect(latest.get("npubPeer")).toBe("2026-01-01T00:00:00.000Z");
		});
	});
});
