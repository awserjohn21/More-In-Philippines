/**
 * mlsEngineShared test for the stale-key-package deadlock fix: the key package
 * is published once and reused within a refresh window, but republished once
 * the cached one is older than that window — so a peer opening a line later
 * always finds a fresh (< STALE_KEY_PACKAGE_MAX_AGE_S) package instead of
 * rejecting a stale one forever.
 */
jest.mock("../../components/Utils/mlsEngine", () => ({
	createEngine: jest.fn(),
}));
jest.mock("../../components/Utils/mlsStateCache", () => ({
	getCachedMlsSnapshot: jest.fn(async () => null),
	putCachedMlsSnapshot: jest.fn(async () => {}),
}));
jest.mock("../../components/Utils/mlsTransport", () => ({
	publishKeyPackage: jest.fn(async () => true),
}));
jest.mock("../../components/Utils/mlsInboxShared", () => ({
	resetSharedInbox: jest.fn(),
}));
jest.mock("nostr-tools", () => ({
	nip19: { decode: jest.fn(() => ({ type: "nsec", data: new Uint8Array(32) })), npubEncode: jest.fn(() => "npubOWN") },
	getPublicKey: jest.fn(() => "ownhex"),
}));

import { ensureOwnKeyPackagePublished, resetSharedMlsEngine } from "../../components/Utils/mlsEngineShared";
import { createEngine } from "../../components/Utils/mlsEngine";
import { publishKeyPackage } from "../../components/Utils/mlsTransport";

const makeSession = () => ({
	publicKeyHex: jest.fn(async () => "ownhex"),
	createKeyPackage: jest.fn(async () => "{}"),
	createGroup: jest.fn(),
	joinGroup: jest.fn(),
	createMessage: jest.fn(),
	processMessage: jest.fn(),
	getGroups: jest.fn(async () => []),
	getMessages: jest.fn(async () => []),
	exportSnapshot: jest.fn(async () => "snap"),
});

beforeEach(() => {
	resetSharedMlsEngine();
	jest.clearAllMocks();
	(createEngine as jest.Mock).mockResolvedValue(makeSession());
});

afterEach(() => jest.useRealTimers());

test("publishes once, reuses within the refresh window, then republishes once stale", async () => {
	jest.useFakeTimers();

	await ensureOwnKeyPackagePublished("nsec1", ["wss://r"]);
	expect(publishKeyPackage).toHaveBeenCalledTimes(1);

	// A second call shortly after reuses the cached publish — no republish.
	await jest.advanceTimersByTimeAsync(10_000);
	await ensureOwnKeyPackagePublished("nsec1", ["wss://r"]);
	expect(publishKeyPackage).toHaveBeenCalledTimes(1);

	// Past the ~90s refresh window, the next call republishes a fresh package.
	await jest.advanceTimersByTimeAsync(85_000); // now ~95s since first publish
	await ensureOwnKeyPackagePublished("nsec1", ["wss://r"]);
	expect(publishKeyPackage).toHaveBeenCalledTimes(2);
});

test("a rejected publish is not treated as a successful timestamped publish (still retries next call)", async () => {
	jest.useFakeTimers();
	(publishKeyPackage as jest.Mock).mockResolvedValueOnce(false); // first attempt rejected by all relays

	const first = await ensureOwnKeyPackagePublished("nsec1", ["wss://r"]);
	expect(first).toBe(false);

	// Immediately retryable (rejection clears the memoized promise), and this
	// time it succeeds — proving the refresh timestamp only advances on success.
	const second = await ensureOwnKeyPackagePublished("nsec1", ["wss://r"]);
	expect(second).toBe(true);
	expect(publishKeyPackage).toHaveBeenCalledTimes(2);
});

test("a publish that THROWS is not memoized: the next call publishes again", async () => {
	// Before the fix, a throw (not a `false`) before any successful publish stayed cached as a
	// rejected promise forever -- every chat socket, room line and presence heartbeat then
	// awaited the same rejection until a reload.
	(publishKeyPackage as jest.Mock).mockRejectedValueOnce(new Error("createKeyPackage failed"));

	expect(await ensureOwnKeyPackagePublished("nsec1", ["wss://r"])).toBe(false);
	expect(await ensureOwnKeyPackagePublished("nsec1", ["wss://r"])).toBe(true);
	expect(publishKeyPackage).toHaveBeenCalledTimes(2);
});

test("a new key package is saved before createKeyPackage returns, so it can't be published unsaved", async () => {
	const { getSharedMlsSession } = await import("../../components/Utils/mlsEngineShared");
	const { putCachedMlsSnapshot } = await import("../../components/Utils/mlsStateCache");
	const order: string[] = [];
	(putCachedMlsSnapshot as jest.Mock).mockImplementation(async () => {
		order.push("persisted");
	});

	const session = await getSharedMlsSession("nsec1");
	await session.createKeyPackage(["wss://r"]);
	order.push("returned");

	expect(order).toEqual(["persisted", "returned"]);
});

test("snapshot writes run one after another, in order", async () => {
	const { getSharedMlsSession, drainMlsPersistence } = await import("../../components/Utils/mlsEngineShared");
	const { putCachedMlsSnapshot } = await import("../../components/Utils/mlsStateCache");
	const inner = makeSession();
	let n = 0;
	inner.exportSnapshot.mockImplementation(async () => `snap-${++n}`);
	(createEngine as jest.Mock).mockResolvedValue(inner);
	const written: string[] = [];
	// The first write is slow; without serializing, the second would land first and the
	// stored snapshot would end up being the OLDER one.
	(putCachedMlsSnapshot as jest.Mock)
		.mockImplementationOnce(async (_npub: string, hex: string) => {
			await new Promise((r) => setTimeout(r, 20));
			written.push(hex);
		})
		.mockImplementation(async (_npub: string, hex: string) => {
			written.push(hex);
		});

	const session = await getSharedMlsSession("nsec1");
	void session.createMessage("g", "one");
	void session.createMessage("g", "two");
	await new Promise((r) => setTimeout(r, 0));
	await drainMlsPersistence();

	expect(written).toEqual(["snap-1", "snap-2"]);
});
