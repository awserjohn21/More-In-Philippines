import "fake-indexeddb/auto";

import {
	clearConversationIndex,
	getConversationIndex,
	markConversationRead,
	recordIncomingMessage,
} from "../../components/Utils/mlsConversationIndex";

describe("mlsConversationIndex", () => {
	it("returns empty when nothing has been recorded yet", async () => {
		expect(await getConversationIndex("npubFresh")).toEqual([]);
	});

	it("records an incoming message and increments unread", async () => {
		await recordIncomingMessage("npubA", "peerhexA", "npubPeerA", "hi", 1700000000);
		await recordIncomingMessage("npubA", "peerhexA", "npubPeerA", "again", 1700000010);

		const rows = await getConversationIndex("npubA");
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			peerPubkeyHex: "peerhexA",
			peerNpub: "npubPeerA",
			lastBody: "again",
			lastAt: 1700000010,
			unreadCount: 2,
		});
	});

	it("tracks separate peers independently", async () => {
		await recordIncomingMessage("npubB", "peerhex1", "npubPeer1", "one", 1700000000);
		await recordIncomingMessage("npubB", "peerhex2", "npubPeer2", "two", 1700000000);

		const rows = await getConversationIndex("npubB");
		expect(rows).toHaveLength(2);
		expect(rows.map((r) => r.peerPubkeyHex).sort()).toEqual(["peerhex1", "peerhex2"]);
	});

	it("markConversationRead zeroes unread for that peer only", async () => {
		await recordIncomingMessage("npubC", "peerhex1", "npubPeer1", "one", 1700000000);
		await recordIncomingMessage("npubC", "peerhex2", "npubPeer2", "two", 1700000000);

		await markConversationRead("npubC", "peerhex1");

		const rows = await getConversationIndex("npubC");
		const peer1 = rows.find((r) => r.peerPubkeyHex === "peerhex1");
		const peer2 = rows.find((r) => r.peerPubkeyHex === "peerhex2");
		expect(peer1?.unreadCount).toBe(0);
		expect(peer2?.unreadCount).toBe(1);
	});

	it("isolates the index between different users", async () => {
		await recordIncomingMessage("npubD1", "peerhex", "npubPeer", "from D1", 1700000000);
		await recordIncomingMessage("npubD2", "peerhex", "npubPeer", "from D2", 1700000000);

		expect((await getConversationIndex("npubD1"))[0].lastBody).toBe("from D1");
		expect((await getConversationIndex("npubD2"))[0].lastBody).toBe("from D2");
	});

	it("clearConversationIndex wipes only that user's data", async () => {
		await recordIncomingMessage("npubE1", "peerhex", "npubPeer", "keep me gone", 1700000000);
		await recordIncomingMessage("npubE2", "peerhex", "npubPeer", "keep me", 1700000000);

		await clearConversationIndex("npubE1");

		expect(await getConversationIndex("npubE1")).toEqual([]);
		expect((await getConversationIndex("npubE2"))[0].lastBody).toBe("keep me");
	});
});
