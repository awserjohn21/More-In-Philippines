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
	getCachedDeviceId: jest.fn(async () => null),
	putCachedDeviceId: jest.fn(async () => {}),
}));
jest.mock("../../components/Utils/mlsTransport", () => ({
	publishKeyPackage: jest.fn(async () => true),
	resolveMlsRelays: jest.fn(async () => ["wss://mine"]),
	retireDeviceKeyPackage: jest.fn(async () => true),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	fetchDmRelays: jest.fn(),
	DEFAULT_RELAYS: ["wss://default"],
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

describe("one chat tab per account", () => {
	afterEach(async () => {
		const { useChatOwnership } = await import("../../components/Chat/chatOwnership");
		useChatOwnership.setState({ status: "off" });
	});

	test("a tab where chat is open elsewhere can't load the keys", async () => {
		const { getSharedMlsSession } = await import("../../components/Utils/mlsEngineShared");
		const { useChatOwnership, ChatElsewhereError } = await import("../../components/Chat/chatOwnership");
		useChatOwnership.setState({ status: "elsewhere" });

		await expect(getSharedMlsSession("nsec1")).rejects.toBeInstanceOf(ChatElsewhereError);
		expect(createEngine).not.toHaveBeenCalled();
	});

	test("a tab that isn't the owner reports a failed key-package publish instead of throwing", async () => {
		const { useChatOwnership } = await import("../../components/Chat/chatOwnership");
		useChatOwnership.setState({ status: "elsewhere" });

		await expect(ensureOwnKeyPackagePublished("nsec1", ["wss://r"])).resolves.toBe(false);
	});

	test("after handing chat over, nothing can change the keys and nothing more is saved", async () => {
		const { getSharedMlsSession, releaseSharedMlsEngine } = await import("../../components/Utils/mlsEngineShared");
		const { putCachedMlsSnapshot } = await import("../../components/Utils/mlsStateCache");
		const { ChatElsewhereError } = await import("../../components/Chat/chatOwnership");
		const session = await getSharedMlsSession("nsec1");

		await releaseSharedMlsEngine();
		const writes = (putCachedMlsSnapshot as jest.Mock).mock.calls.length;

		await expect(session.createMessage("g", "late")).rejects.toBeInstanceOf(ChatElsewhereError);
		await expect(session.processMessage("{}")).rejects.toBeInstanceOf(ChatElsewhereError);
		await expect(session.createGroup("{}", [], "dm")).rejects.toBeInstanceOf(ChatElsewhereError);
		await expect(session.joinGroup("{}", "id")).rejects.toBeInstanceOf(ChatElsewhereError);
		await expect(session.createKeyPackage([])).rejects.toBeInstanceOf(ChatElsewhereError);
		expect((putCachedMlsSnapshot as jest.Mock).mock.calls.length).toBe(writes);
	});

	test("handing over waits for a change already in progress and saves it first", async () => {
		const { getSharedMlsSession, releaseSharedMlsEngine } = await import("../../components/Utils/mlsEngineShared");
		const { putCachedMlsSnapshot } = await import("../../components/Utils/mlsStateCache");
		const inner = makeSession();
		let finishSend: (value: string) => void = () => {};
		inner.createMessage.mockImplementation(() => new Promise((r) => (finishSend = r)));
		(createEngine as jest.Mock).mockResolvedValue(inner);
		const session = await getSharedMlsSession("nsec1");

		const send = session.createMessage("g", "in flight");
		let released = false;
		const release = releaseSharedMlsEngine().then(() => {
			released = true;
		});
		await new Promise((r) => setTimeout(r, 0));
		expect(released).toBe(false);

		finishSend("{}");
		await send;
		await release;
		expect(putCachedMlsSnapshot).toHaveBeenCalledWith("npubOWN", "snap");
	});

	test("adding a device to a room saves the keys, and is refused once chat has moved to another tab", async () => {
		const { getSharedMlsSession, releaseSharedMlsEngine, drainMlsPersistence } = await import(
			"../../components/Utils/mlsEngineShared"
		);
		const { putCachedMlsSnapshot } = await import("../../components/Utils/mlsStateCache");
		const { ChatElsewhereError } = await import("../../components/Chat/chatOwnership");
		const inner = Object.assign(makeSession(), {
			addMembers: jest.fn(async () => ({ commitEventJson: "{}", welcomeRumors: ["welcome"] })),
			mergePendingCommit: jest.fn(async () => {}),
		});
		(createEngine as jest.Mock).mockResolvedValue(inner);
		const session = await getSharedMlsSession("nsec1");

		await expect(session.addMembers("g", ["phone-key-package"])).resolves.toEqual({
			commitEventJson: "{}",
			welcomeRumors: ["welcome"],
		});
		await session.mergePendingCommit("g");
		await drainMlsPersistence();
		expect(putCachedMlsSnapshot).toHaveBeenCalledTimes(2);

		await releaseSharedMlsEngine();
		await expect(session.addMembers("g", ["phone-key-package"])).rejects.toBeInstanceOf(ChatElsewhereError);
		await expect(session.mergePendingCommit("g")).rejects.toBeInstanceOf(ChatElsewhereError);
	});

	test("a tab whose chat was taken by force saves nothing more", async () => {
		const { getSharedMlsSession, releaseSharedMlsEngine } = await import("../../components/Utils/mlsEngineShared");
		const { putCachedMlsSnapshot } = await import("../../components/Utils/mlsStateCache");
		const inner = makeSession();
		let finishSend: (value: string) => void = () => {};
		inner.createMessage.mockImplementation(() => new Promise((r) => (finishSend = r)));
		(createEngine as jest.Mock).mockResolvedValue(inner);
		const session = await getSharedMlsSession("nsec1");

		const send = session.createMessage("g", "in flight");
		await releaseSharedMlsEngine({ abandon: true });
		finishSend("{}");
		await send;
		await new Promise((r) => setTimeout(r, 0));
		expect(putCachedMlsSnapshot).not.toHaveBeenCalled();
	});
});

// Several devices of one account: each install has its own id, kept with its chat keys, so its
// mailbox key replaces only its own on the relays and a room can include every device.
describe("this device's id", () => {
	test("is made once, kept after a reload, and given to the engine", async () => {
		const { getSharedMlsSession, getOwnDeviceId } = await import("../../components/Utils/mlsEngineShared");
		const { getCachedDeviceId, putCachedDeviceId } = await import("../../components/Utils/mlsStateCache");

		await getSharedMlsSession("nsec1");
		const made = (putCachedDeviceId as jest.Mock).mock.calls[0]?.[1] as string;
		expect(made).toMatch(/^[0-9a-f]{64}$/);
		expect(createEngine).toHaveBeenLastCalledWith("nsec1", undefined, made);
		expect(getOwnDeviceId()).toBe(made);

		// A reload: same account, stored id.
		resetSharedMlsEngine();
		(getCachedDeviceId as jest.Mock).mockResolvedValueOnce(made);
		await getSharedMlsSession("nsec1");
		expect(createEngine).toHaveBeenLastCalledWith("nsec1", undefined, made);
		expect(putCachedDeviceId).toHaveBeenCalledTimes(1);
	});
});

describe("logging out", () => {
	const settle = async () => {
		for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
	};

	test("asks the relays to drop this device's mailbox key", async () => {
		const { retireThisDevice } = await import("../../components/Utils/mlsEngineShared");
		const { getCachedDeviceId } = await import("../../components/Utils/mlsStateCache");
		const { retireDeviceKeyPackage } = await import("../../components/Utils/mlsTransport");
		(getCachedDeviceId as jest.Mock).mockResolvedValueOnce("d".repeat(64));

		await retireThisDevice("npubOWN", "nsec1");
		// Read before returning: the caller clears the store straight after.
		expect(getCachedDeviceId).toHaveBeenCalledWith("npubOWN");
		await settle();
		expect(retireDeviceKeyPackage).toHaveBeenCalledWith(expect.any(Uint8Array), "d".repeat(64), ["wss://mine"]);
	});

	test("a relay failure never holds up or fails logout", async () => {
		const { retireThisDevice } = await import("../../components/Utils/mlsEngineShared");
		const { getCachedDeviceId } = await import("../../components/Utils/mlsStateCache");
		const { retireDeviceKeyPackage } = await import("../../components/Utils/mlsTransport");
		(getCachedDeviceId as jest.Mock).mockResolvedValueOnce("d".repeat(64));
		(retireDeviceKeyPackage as jest.Mock).mockRejectedValueOnce(new Error("offline"));
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

		await expect(retireThisDevice("npubOWN", "nsec1")).resolves.toBeUndefined();
		await settle();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	test("a device that never opened chat has no key to drop", async () => {
		const { retireThisDevice } = await import("../../components/Utils/mlsEngineShared");
		const { retireDeviceKeyPackage } = await import("../../components/Utils/mlsTransport");
		(retireDeviceKeyPackage as jest.Mock).mockClear();

		await retireThisDevice("npubOWN", "nsec1");
		await settle();
		expect(retireDeviceKeyPackage).not.toHaveBeenCalled();
	});
});
