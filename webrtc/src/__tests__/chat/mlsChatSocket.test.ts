/**
 * MlsChatSocket contract tests (AD-65 / M5). The wasm engine + relay transport
 * are mocked (the real crypto+relay flow is covered by `npm run verify:mls-relay`);
 * these assert MlsChatSocket drives the ChatSocketHandlers contract correctly:
 * NIP-07 rejection, the deterministic-initiator handshake, onMessage mapping,
 * queued-send-then-flush, and teardown.
 */
jest.mock("../../components/Utils/mlsEngine", () => ({
	createEngine: jest.fn(),
}));
jest.mock("../../components/Utils/mlsTransport", () => ({
	publishKeyPackage: jest.fn(async () => true),
	fetchPeerKeyPackage: jest.fn(async () => null),
	sendWelcome: jest.fn(async () => true),
	sendGroupMessage: jest.fn(async () => true),
	openInbox: jest.fn(),
}));
jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	convertToHex: jest.fn((npub: string) => npub.replace("npub", "hex")),
	fetchDmRelays: jest.fn(async () => ["wss://relay.one"]),
	DEFAULT_RELAYS: ["wss://default"],
}));
jest.mock("nostr-tools", () => ({
	nip19: {
		decode: jest.fn(() => ({ type: "nsec", data: new Uint8Array(32) })),
		npubEncode: jest.fn(() => "npubOWN"),
	},
	getPublicKey: jest.fn(() => "ownhex"),
}));

import { MlsChatSocket } from "../../components/Utils/mlsChatSocket";
import { createEngine } from "../../components/Utils/mlsEngine";
import { resetSharedMlsEngine } from "../../components/Utils/mlsEngineShared";
import {
	publishKeyPackage,
	fetchPeerKeyPackage,
	sendWelcome,
	sendGroupMessage,
	openInbox,
} from "../../components/Utils/mlsTransport";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { fetchDmRelays } from "../../components/Utils/NostrUtilsGlobal";
import type { InboxHandlers } from "../../components/Utils/mlsTransport";
import type { ChatSocketHandlers } from "../../components/Utils/chatSocket";

const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

// A fresh (just-published) key package fetch result, vs. one old enough to be
// a leftover from a prior (unpersisted) session — see STALE_KEY_PACKAGE_MAX_AGE_S.
const freshKp = (eventJson = "peer-kp-json") => ({ eventJson, createdAt: Math.floor(Date.now() / 1000) });
const staleKp = (ageS: number, eventJson = "peer-kp-json") => ({
	eventJson,
	createdAt: Math.floor(Date.now() / 1000) - ageS,
});

// A fake MlsSession whose pubkey is configurable so we can force the
// initiator/non-initiator branch (initiator = smaller hex pubkey).
const makeSession = (ownHex: string) => ({
	publicKeyHex: jest.fn(async () => ownHex),
	createKeyPackage: jest.fn(async () => "{}"),
	createGroup: jest.fn(async () => ({ mlsGroupId: "group-1", welcomeRumors: ["welcome-json"] })),
	joinGroup: jest.fn(async () => ({ mlsGroupId: "group-1" })),
	createMessage: jest.fn(async () => "message-event-json"),
	processMessage: jest.fn(),
	getGroups: jest.fn(
		async (): Promise<{ mlsGroupId: string; nostrGroupId: string; name: string; memberPubkeys: string[] }[]> => [],
	),
	getMessages: jest.fn(
		async (): Promise<{ id: string; sender: string; content: string; tags: string[][]; createdAt: number }[]> => [],
	),
	exportSnapshot: jest.fn(async () => "snapshot-hex"),
});

let inboxHandlers: Required<InboxHandlers>;
const makeHandlers = (): ChatSocketHandlers => ({
	onOpen: jest.fn(),
	onClose: jest.fn(),
	onHistory: jest.fn(),
	onMessage: jest.fn(),
	onError: jest.fn(),
});

beforeEach(() => {
	jest.clearAllMocks();
	// mlsEngineShared caches the engine + key-package-publish per nsec across
	// every open conversation (AD-65 M2 phase 4) -- reset it so each test's own
	// createEngine/publishKeyPackage mocks actually get exercised, instead of
	// silently reusing whatever a prior test's shared engine already resolved.
	resetSharedMlsEngine();
	(openInbox as jest.Mock).mockImplementation((...args: unknown[]) => {
		inboxHandlers = args[4] as Required<InboxHandlers>;
		return { refresh: jest.fn(async () => {}), close: jest.fn() };
	});
	(getNamespacedAccountInfo as jest.Mock).mockReturnValue({ signerType: "nsec", nsec: "nsec1xxx" });
});

test("rejects NIP-07 signers without setup", () => {
	(getNamespacedAccountInfo as jest.Mock).mockReturnValue({ signerType: "nip-07" });
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	expect(handlers.onError).toHaveBeenCalledWith("NIP07_UNSUPPORTED");
	expect(createEngine).not.toHaveBeenCalled();
});

test("initiator (smaller pubkey) fetches peer key package, creates group, sends welcome, opens", async () => {
	(createEngine as jest.Mock).mockResolvedValue(makeSession("aaa")); // own "hexPEER" > "aaa"? peer = npubPEER->hexPEER
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(freshKp());
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers); // peer hex = "hexPEER"; own "aaa" < "hexPEER" => initiator
	await flush();

	expect(publishKeyPackage).toHaveBeenCalled();
	expect(fetchPeerKeyPackage).toHaveBeenCalledWith("hexPEER", ["wss://relay.one", "wss://default"]);
	expect(sendWelcome).toHaveBeenCalledWith(
		"welcome-json",
		"hexPEER",
		expect.any(Uint8Array),
		["wss://relay.one", "wss://default"],
	);
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
});

test("a brand-new account (no published relay list) still gets DEFAULT_RELAYS, not just the peer's relays", async () => {
	// A fresh signup never publishes a NIP-65/NIP-17 relay list, so
	// fetchDmRelays(own) is []. Without DEFAULT_RELAYS always included, the
	// handshake would run entirely on the peer's relay set with zero
	// redundancy of its own -- the bug behind "new accounts stuck connecting".
	(fetchDmRelays as jest.Mock).mockImplementation(async (pubkeyHex: string) =>
		pubkeyHex === "hexPEER" ? ["wss://peer-relay"] : [],
	);
	(createEngine as jest.Mock).mockResolvedValue(makeSession("aaa"));
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(freshKp());
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(fetchPeerKeyPackage).toHaveBeenCalledWith("hexPEER", ["wss://peer-relay", "wss://default"]);
});

test("non-initiator (larger pubkey) waits and opens on inbox onGroupJoined", async () => {
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz")); // own "zzz" > "hexPEER" => non-initiator
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(fetchPeerKeyPackage).not.toHaveBeenCalled();
	expect(handlers.onOpen).not.toHaveBeenCalled();

	inboxHandlers.onGroupJoined({ mlsGroupId: "group-1" });
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
});

test("maps an incoming MLS message to a ChatMessage", async () => {
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz"));
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	inboxHandlers.onMessage({ id: "evt1", sender: "hexPEER", content: "hi", tags: [], createdAt: 1700000000 });
	expect(handlers.onMessage).toHaveBeenCalledWith({
		id: "evt1",
		conversation_id: -1,
		sender_user_id: "hexPEER",
		body: "hi",
		created_at: new Date(1700000000 * 1000).toISOString(),
	});
});

test("send before the group is ready queues, then flushes on ready", async () => {
	const session = makeSession("aaa");
	(createEngine as jest.Mock).mockResolvedValue(session);
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(null); // handshake stalls -> not ready
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(handlers.onOpen).not.toHaveBeenCalled();
	expect(socket.send("queued")).toBe(true);
	expect(session.createMessage).not.toHaveBeenCalled();

	inboxHandlers.onGroupJoined({ mlsGroupId: "group-1" }); // becomes ready
	await flush();
	expect(session.createMessage).toHaveBeenCalledWith("group-1", "queued");
	expect(sendGroupMessage).toHaveBeenCalled();
});

test("retries publishing its own key package until a relay actually accepts it, before doing anything else", async () => {
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz")); // non-initiator; isolates this from establishGroup
	let calls = 0;
	(publishKeyPackage as jest.Mock).mockImplementation(async () => {
		calls++;
		return calls > 3; // rejected by all relays for the first 3 attempts
	});
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	for (let i = 0; i < 3; i++) {
		await Promise.resolve();
		await jest.advanceTimersByTimeAsync(3000);
	}
	await Promise.resolve();

	expect(calls).toBe(4); // 3 rejections + the accepted attempt, then it stops
	expect(openInbox).toHaveBeenCalled(); // only proceeds once the publish actually succeeded
	jest.useRealTimers();
});

test("initiator keeps retrying fetchPeerKeyPackage indefinitely, past the old fixed-5 limit, until it succeeds", async () => {
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("aaa")); // initiator
	let calls = 0;
	(fetchPeerKeyPackage as jest.Mock).mockImplementation(async () => {
		calls++;
		return calls > 8 ? freshKp() : null; // succeeds well past the old 5-attempt cap
	});
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	for (let i = 0; i < 8; i++) {
		await Promise.resolve();
		await jest.advanceTimersByTimeAsync(3000);
	}
	await Promise.resolve();

	expect(calls).toBeGreaterThan(5); // proves it didn't give up at the old cap
	expect(handlers.onOpen).toHaveBeenCalledTimes(1); // and it eventually connects
	jest.useRealTimers();
});

test("initiator retries sendWelcome until a relay accepts it (result no longer ignored)", async () => {
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("aaa")); // initiator
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(freshKp());
	let welcomeCalls = 0;
	(sendWelcome as jest.Mock).mockImplementation(async () => {
		welcomeCalls++;
		return welcomeCalls > 2; // rejected by all relays for the first 2 attempts
	});
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	for (let i = 0; i < 3; i++) {
		await Promise.resolve();
		await jest.advanceTimersByTimeAsync(3000);
	}
	await Promise.resolve();

	expect(welcomeCalls).toBe(3); // 2 rejections + the accepted attempt, then stops
	jest.useRealTimers();
});

test("ignores a stale key package (leftover from a prior session) and keeps retrying until a fresh one appears", async () => {
	// The live bug: mdk-core mints a fresh random `d` tag every publish (NIP-33
	// addressable), so old key packages from earlier page loads never get
	// replaced and stay fetchable forever. Joining against one whose session no
	// longer exists fails with "no matching key package in the key store" — so a
	// key package older than STALE_KEY_PACKAGE_MAX_AGE_S must be treated as not
	// found, not used.
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("aaa")); // initiator
	let calls = 0;
	(fetchPeerKeyPackage as jest.Mock).mockImplementation(async () => {
		calls++;
		return calls <= 2 ? staleKp(999) : freshKp(); // stale twice, then a fresh one
	});
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	for (let i = 0; i < 2; i++) {
		await Promise.resolve();
		await jest.advanceTimersByTimeAsync(3000);
	}
	await Promise.resolve();

	expect(calls).toBe(3); // 2 stale (ignored) + the fresh one that succeeds
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
	jest.useRealTimers();
});

test("setup retries after a thrown error (e.g. a transient relay failure) instead of dying permanently", async () => {
	jest.useFakeTimers();
	let calls = 0;
	(createEngine as jest.Mock).mockImplementation(async () => {
		calls++;
		if (calls === 1) throw new Error("connection failed");
		return makeSession("zzz");
	});
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	await jest.advanceTimersByTimeAsync(0); // flush microtasks (mlsEngineShared awaits the cache lookup first)
	expect(handlers.onError).toHaveBeenCalledWith("MLS_SETUP_FAILED");
	expect(openInbox).not.toHaveBeenCalled();

	await jest.advanceTimersByTimeAsync(3000);
	await jest.advanceTimersByTimeAsync(0);

	expect(calls).toBe(2);
	expect(openInbox).toHaveBeenCalled(); // second attempt succeeded
	jest.useRealTimers();
});

test("a relay-resolution failure after the engine already exists does NOT recreate the engine", async () => {
	// The FIX 6 bug: setup() used to retry EVERYTHING (including engine
	// creation) on any later failure, silently orphaning an already-published
	// key package's private material in the discarded engine. Each phase must
	// now retry only itself.
	jest.useFakeTimers();
	let engineCalls = 0;
	(createEngine as jest.Mock).mockImplementation(async () => {
		engineCalls++;
		return makeSession("zzz");
	});
	// resolveRelays calls fetchDmRelays twice per attempt (own + peer); queue
	// one-time rejections for both calls of the first attempt only. Falls back
	// to the default resolved value (set in the module mock above) once the
	// queue is exhausted — avoids leaking a custom implementation into later
	// tests.
	(fetchDmRelays as jest.Mock)
		.mockRejectedValueOnce(new Error("connection failed"))
		.mockRejectedValueOnce(new Error("connection failed"));
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	await Promise.resolve();
	await jest.advanceTimersByTimeAsync(3000);
	await Promise.resolve();
	await Promise.resolve();

	expect(engineCalls).toBe(1); // engine creation never re-ran
	expect(openInbox).toHaveBeenCalled(); // and setup completed once relays resolved
	jest.useRealTimers();
});

test("close tears down the inbox and fires onClose", async () => {
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz"));
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();
	socket.close();
	expect(handlers.onClose).toHaveBeenCalled();
});

test("opening a second conversation reuses the shared engine and does not republish the key package", async () => {
	// AD-65 M2 phase 4: one engine + one key-package publish per logged-in user,
	// not one per conversation. Previously each MlsChatSocket created its own
	// engine and republished unconditionally -- part of why stale key-package
	// debris piled up on relays so fast.
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz"));
	const handlers1 = makeHandlers();
	new MlsChatSocket("npubPEER", handlers1);
	await flush();

	const handlers2 = makeHandlers();
	new MlsChatSocket("npubOTHERPEER", handlers2);
	await flush();

	expect(createEngine).toHaveBeenCalledTimes(1);
	expect(publishKeyPackage).toHaveBeenCalledTimes(1);
});

test("recognizes a group with this peer already restored from a snapshot, instead of creating a redundant one", async () => {
	// AD-65 M2 live-retest bug: after a reload, a restored engine may already
	// have a group with this peer, but MlsChatSocket always starts with
	// groupId=null. Without checking getGroups() first, establishGroup would
	// fetch-and-create a brand new group instead of recognizing the existing
	// one -- and onOpen would never fire even though messages are already
	// decrypting fine via the inbox's own refresh().
	const session = makeSession("aaa"); // would be the initiator if it ever ran establishGroup
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "restored-group-1", nostrGroupId: "ng1", name: "Direct message", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
	expect(fetchPeerKeyPackage).not.toHaveBeenCalled();
	expect(session.createGroup).not.toHaveBeenCalled();
});

test("replays message history via onHistory when a restored group is recognized (reload bug)", async () => {
	// The actual reported bug: after a reload, the chat reconnected and could
	// send/receive NEW messages fine, but showed an EMPTY message list -- the
	// engine's own persisted message history was never replayed to the UI.
	const session = makeSession("aaa");
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "restored-group-1", nostrGroupId: "ng1", name: "Direct message", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	session.getMessages.mockResolvedValue([
		{ id: "evt1", sender: "hexPEER", content: "before reload", tags: [], createdAt: 1700000000 },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(session.getMessages).toHaveBeenCalledWith("restored-group-1");
	expect(handlers.onHistory).toHaveBeenCalledWith([
		{
			id: "evt1",
			conversation_id: -1,
			sender_user_id: "hexPEER",
			body: "before reload",
			created_at: new Date(1700000000 * 1000).toISOString(),
		},
	]);
});
