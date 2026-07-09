import "fake-indexeddb/auto";

import {
	clearMlsStateCache,
	getCachedMlsSnapshot,
	putCachedMlsSnapshot,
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
