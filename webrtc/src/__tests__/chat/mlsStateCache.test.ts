import "fake-indexeddb/auto";

import {
	clearMlsStateCache,
	getCachedCreatedGroup,
	getLeftOut,
	getCachedMlsSnapshot,
	getRoomDevices,
	getCachedUnwrap,
	pruneCachedUnwraps,
	putCachedCreatedGroup,
	putCachedMlsSnapshot,
	putCachedUnwrap,
	markLeftOutAnswered,
	putLeftOut,
	putRoomDevices,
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

// The newest invitation that left this device out, and whether it has been answered with a room
// that includes this device. Relays and the unwrap cache replay invitations on every reload, so
// without it each reload would build another room.
describe("the record of a left-out invitation", () => {
	it("is empty until one is recorded", async () => {
		expect(await getLeftOut("npubL0", "peerhex")).toBeNull();
	});

	it("starts unanswered and is kept per peer", async () => {
		await putLeftOut("npubL1", "peerA", 100);
		await putLeftOut("npubL1", "peerB", 200);
		expect(await getLeftOut("npubL1", "peerA")).toEqual({ at: 100, answered: false });
		expect(await getLeftOut("npubL1", "peerB")).toEqual({ at: 200, answered: false });
	});

	it("never moves backwards, so a replayed older invitation changes nothing", async () => {
		await putLeftOut("npubL2", "peerhex", 200);
		await markLeftOutAnswered("npubL2", "peerhex", 200);
		await putLeftOut("npubL2", "peerhex", 100);
		await putLeftOut("npubL2", "peerhex", 200);
		expect(await getLeftOut("npubL2", "peerhex")).toEqual({ at: 200, answered: true });
	});

	it("a newer invitation after an answer is unanswered again", async () => {
		await putLeftOut("npubL3", "peerhex", 100);
		await markLeftOutAnswered("npubL3", "peerhex", 100);
		await putLeftOut("npubL3", "peerhex", 300);
		expect(await getLeftOut("npubL3", "peerhex")).toEqual({ at: 300, answered: false });
	});

	it("an answer does not cover an invitation newer than it", async () => {
		await putLeftOut("npubL4", "peerhex", 300);
		await markLeftOutAnswered("npubL4", "peerhex", 200);
		expect(await getLeftOut("npubL4", "peerhex")).toEqual({ at: 300, answered: false });
	});

	it("is wiped at logout", async () => {
		await putLeftOut("npubL5", "peerhex", 100);
		await clearMlsStateCache("npubL5");
		expect(await getLeftOut("npubL5", "peerhex")).toBeNull();
	});
});

// Which of the other person's devices the current room holds. A device missing from it, such as a
// reinstalled phone, makes the web build a room that phone can read.
describe("the record of a room's devices", () => {
	it("is empty until one is recorded", async () => {
		expect(await getRoomDevices("npubR0", "peerhex")).toBeNull();
	});

	it("is kept per peer", async () => {
		await putRoomDevices("npubR1", "peerA", { groupId: "room-a", deviceIds: ["pc"] });
		await putRoomDevices("npubR1", "peerB", { groupId: "room-b", deviceIds: ["phone", "pc"] });
		expect(await getRoomDevices("npubR1", "peerA")).toEqual({ groupId: "room-a", deviceIds: ["pc"] });
		expect(await getRoomDevices("npubR1", "peerB")).toEqual({ groupId: "room-b", deviceIds: ["phone", "pc"] });
	});

	it("a later record replaces the earlier one", async () => {
		await putRoomDevices("npubR2", "peerhex", { groupId: "room-1", deviceIds: ["pc"] });
		await putRoomDevices("npubR2", "peerhex", { groupId: "room-2", deviceIds: ["pc", "phone2"] });
		expect(await getRoomDevices("npubR2", "peerhex")).toEqual({ groupId: "room-2", deviceIds: ["pc", "phone2"] });
	});

	it("a malformed record reads as none", async () => {
		await putRoomDevices("npubR3", "peerhex", { groupId: "room-1", deviceIds: [7 as unknown as string] });
		expect(await getRoomDevices("npubR3", "peerhex")).toBeNull();
	});

	it("is wiped at logout", async () => {
		await putRoomDevices("npubR4", "peerhex", { groupId: "room-1", deviceIds: ["pc"] });
		await clearMlsStateCache("npubR4");
		expect(await getRoomDevices("npubR4", "peerhex")).toBeNull();
	});
});
