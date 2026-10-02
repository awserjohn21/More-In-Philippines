import "fake-indexeddb/auto";

// chatCache.ts imports idCompare (a real value, not just types) from chatSocket.ts, which in
// turn imports config/api.ts — that file uses Vite's `import.meta.env`, ESM-only syntax
// ts-jest's default CJS transform can't parse. Shimmed here rather than reworking the
// transform pipeline; nothing in this file needs real env values.
jest.mock("../../config/api", () => ({ CHAT_WS_URL: "wss://test.invalid", CHAT_TRANSPORT: "websocket" }));

import {
	clearChatCache,
	countUnreadSince,
	getCachedMessages,
	getCachedPeerActivity,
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

	// getCachedPeerActivity backs the conversation-list stale-date/stale-preview/stale-unread fix
	// (AD-101 Phase 6 §8, extended for message preview + unread count): under the MLS transport
	// no message reaches the backend, so this cache is the only place the true last-message
	// time/body/sender per peer exists.
	describe("getCachedPeerActivity", () => {
		it("returns the newest cached message per peer, across multiple peers in one account", async () => {
			await putCachedMessages("npubF", "npubPeer1", [
				msg(1, "older", "2026-01-01T00:00:00.000Z"),
				msg(2, "newer", "2026-01-03T00:00:00.000Z"),
			]);
			await putCachedMessages("npubF", "npubPeer2", [msg(1, "peer2 only", "2026-01-02T00:00:00.000Z")]);

			const activity = await getCachedPeerActivity("npubF");
			expect(activity.get("npubPeer1")?.latest).toEqual({
				createdAt: "2026-01-03T00:00:00.000Z",
				body: "newer",
				senderUserId: 7,
			});
			expect(activity.get("npubPeer2")?.latest.createdAt).toBe("2026-01-02T00:00:00.000Z");
			expect(activity.size).toBe(2);
		});

		it("returns an empty map for an account with no cached messages", async () => {
			const activity = await getCachedPeerActivity("npubG-never-cached");
			expect(activity.size).toBe(0);
		});

		it("does not mix another account's cache into the result", async () => {
			await putCachedMessages("npubH1", "npubPeer", [msg(1, "h1", "2026-01-01T00:00:00.000Z")]);
			await putCachedMessages("npubH2", "npubPeer", [msg(1, "h2", "2026-01-05T00:00:00.000Z")]);

			const activity = await getCachedPeerActivity("npubH1");
			expect(activity.get("npubPeer")?.latest.createdAt).toBe("2026-01-01T00:00:00.000Z");
		});

		it("collects every cached message for a peer, not just the newest", async () => {
			await putCachedMessages("npubI", "npubPeer", [
				msg(1, "one", "2026-01-01T00:00:00.000Z"),
				msg(2, "two", "2026-01-02T00:00:00.000Z"),
				msg(3, "three", "2026-01-03T00:00:00.000Z"),
			]);

			const activity = await getCachedPeerActivity("npubI");
			expect(activity.get("npubPeer")?.messages).toHaveLength(3);
		});
	});

	describe("countUnreadSince", () => {
		const messages = [
			{ createdAt: "2026-01-01T00:00:00.000Z", senderUserId: 7 }, // peer, old
			{ createdAt: "2026-01-02T00:00:00.000Z", senderUserId: 7 }, // peer, new
			{ createdAt: "2026-01-03T00:00:00.000Z", senderUserId: 42 }, // me, new
		];

		it("counts only messages from the peer, newer than lastReadAt", () => {
			expect(countUnreadSince(messages, [7], "2026-01-01T12:00:00.000Z")).toBe(1);
		});

		it("counts every peer message when lastReadAt is null", () => {
			expect(countUnreadSince(messages, [7], null)).toBe(2);
		});

		it("never counts messages from the peer's own identifiers as unread from someone else", () => {
			expect(countUnreadSince(messages, [42], null)).toBe(1);
		});

		it("returns 0 when there are no peer identifiers to match", () => {
			expect(countUnreadSince(messages, [], null)).toBe(0);
		});
	});
});

describe("chatCache blank rows", () => {
	// Older MLS builds cached video-room chat challenge traffic as empty messages (a 1:1 chat
	// that had been wrongly joined to a room line's group). Nothing the composer sends is empty,
	// so such rows are skipped on read: no empty bubbles, no blank previews, no phantom unread.
	it("skips rows with no text and no attachment, everywhere they're read", async () => {
		await putCachedMessages("npubBlank", "npubPeer", [
			msg(1, "real", "2026-01-01T00:00:00.000Z"),
			msg(2, "", "2026-01-02T00:00:00.000Z"),
			msg(3, "   ", "2026-01-03T00:00:00.000Z"),
		]);

		expect((await getCachedMessages("npubBlank", "npubPeer")).map((m) => m.body)).toEqual(["real"]);
		const activity = (await getCachedPeerActivity("npubBlank")).get("npubPeer");
		expect(activity?.latest.body).toBe("real");
		expect(activity?.messages).toHaveLength(1);
	});

	it("keeps an attachment-only message", async () => {
		await putCachedMessages("npubAttach", "npubPeer", [
			{ ...msg(1, "", "2026-01-01T00:00:00.000Z"), attachments: [{ url: "u" } as never] },
		]);
		expect(await getCachedMessages("npubAttach", "npubPeer")).toHaveLength(1);
	});
});
