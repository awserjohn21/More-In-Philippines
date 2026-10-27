import "fake-indexeddb/auto";

import {
	clearMlsStateCache,
	getCachedCreatedGroup,
	getCachedMlsSnapshot,
	getCachedUnwrap,
	pruneCachedUnwraps,
	putCachedCreatedGroup,
	putCachedMlsSnapshot,
	putCachedUnwrap,
} from "../../components/Utils/mlsStateCache";

describe("mlsStateCache", () => {
	it("returns null when nothing has been cached yet", async () => {
		expect(await getCachedMlsSnapshot("npubFresh")).toBeNull();
	});

	it("round-trips a snapshot for a given npub", async () => {
		await putCachedMlsSnapshot("npubA", "snapshot-hex-1");
		expect(await getCachedMlsSnapshot("npubA")).toBe("snapshot-hex-1");
	});

	it("overwrites rather than accumulates on repeated saves", async () => {
		await putCachedMlsSnapshot("npubB", "first");
		await putCachedMlsSnapshot("npubB", "second");
		expect(await getCachedMlsSnapshot("npubB")).toBe("second");
	});

	it("isolates the cache between different users", async () => {
		await putCachedMlsSnapshot("npubC1", "from C1");
		await putCachedMlsSnapshot("npubC2", "from C2");

		expect(await getCachedMlsSnapshot("npubC1")).toBe("from C1");
		expect(await getCachedMlsSnapshot("npubC2")).toBe("from C2");
	});

	it("clearMlsStateCache wipes only that user's data", async () => {
		await putCachedMlsSnapshot("npubD1", "keep me gone");
		await putCachedMlsSnapshot("npubD2", "keep me");

		await clearMlsStateCache("npubD1");

		expect(await getCachedMlsSnapshot("npubD1")).toBeNull();
		expect(await getCachedMlsSnapshot("npubD2")).toBe("keep me");
	});

	it("does not cache an empty snapshot", async () => {
		await putCachedMlsSnapshot("npubE", "");
		expect(await getCachedMlsSnapshot("npubE")).toBeNull();
	});
});

// Whether the other person's key was live when a room was built decides the two-rooms
// tie-break: a room built from an older key may be one they can't read.
describe("the record of a room this account built", () => {
	it("keeps whether it was built from a live key", async () => {
		await putCachedCreatedGroup("npubE", "peerhex", { groupId: "room-1", at: 100, liveKey: true });
		expect(await getCachedCreatedGroup("npubE", "peerhex")).toEqual({ groupId: "room-1", at: 100, liveKey: true });
	});

	it("an older record without the flag reads back without it", async () => {
		await putCachedCreatedGroup("npubF", "peerhex", { groupId: "room-2", at: 100 });
		expect(await getCachedCreatedGroup("npubF", "peerhex")).toEqual({ groupId: "room-2", at: 100 });
	});
});

// Gift wraps already opened, so a reload replaying days of them doesn't open each again (two
// extension round trips each for a NIP-07 login).
describe("the record of opened gift wraps", () => {
	const rumor = { kind: 444, content: "welcome", tags: [], created_at: 1, pubkey: "peer", id: "r1" };

	it("remembers an invitation, and a wrap that wasn't ours", async () => {
		await putCachedUnwrap("npubW", "wrap-1", 1_000, rumor);
		await putCachedUnwrap("npubW", "wrap-2", 1_000, null);
		expect(await getCachedUnwrap("npubW", "wrap-1")).toEqual(rumor);
		expect(await getCachedUnwrap("npubW", "wrap-2")).toBeNull();
		expect(await getCachedUnwrap("npubW", "wrap-3")).toBeUndefined();
	});

	it("forgets wraps older than the replay window, keeping newer ones", async () => {
		await putCachedUnwrap("npubP", "old", 100, rumor);
		await putCachedUnwrap("npubP", "new", 900, rumor);
		await pruneCachedUnwraps("npubP", 500);
		expect(await getCachedUnwrap("npubP", "old")).toBeUndefined();
		expect(await getCachedUnwrap("npubP", "new")).toEqual(rumor);
		expect(await getCachedMlsSnapshot("npubP")).toBeNull();
	});

	it("is wiped at logout with the rest of the chat keys", async () => {
		await putCachedUnwrap("npubL", "wrap-1", 1_000, rumor);
		await clearMlsStateCache("npubL");
		expect(await getCachedUnwrap("npubL", "wrap-1")).toBeUndefined();
	});
});
