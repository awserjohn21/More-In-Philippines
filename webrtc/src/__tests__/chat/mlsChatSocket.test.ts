/**
 * MlsChatSocket contract tests (AD-65 / M5, updated for the room-chat
 * migration's shared-inbox fix). The wasm engine + relay transport are
 * mocked (the real crypto+relay flow is covered by `npm run verify:mls-relay`);
 * these assert MlsChatSocket drives the ChatSocketHandlers contract correctly:
 * NIP-07 rejection, the deterministic-initiator handshake, onMessage mapping,
 * queued-send-then-flush, and teardown.
 *
 * `MlsChatSocket` no longer calls `mlsTransport`'s `openInbox` directly — it
 * goes through the shared per-user inbox (`mlsInboxShared.ts`, added to fix
 * cross-talk/duplicate-processing when several conversations are open
 * concurrently, as pairwise room-chat fan-out requires). These tests mock
 * `mlsInboxShared` directly so they exercise MlsChatSocket's own contract in
 * isolation; the shared inbox's own routing logic has its own test file,
 * `mlsInboxShared.test.ts`.
 */
jest.mock("../../components/Utils/mlsEngine", () => ({
	createEngine: jest.fn(),
}));
jest.mock("../../components/Utils/mlsTransport", () => ({
	publishKeyPackage: jest.fn(async () => true),
	fetchPeerKeyPackage: jest.fn(async () => null),
	sendWelcome: jest.fn(async () => true),
	sendGroupMessage: jest.fn(async () => true),
	defaultPool: jest.fn(() => ({})),
	// Reimplements resolveMlsRelays' own union-with-defaults logic against the
	// (separately mocked) NostrUtilsGlobal, rather than exercising the real
	// function -- the real one also calls this same module's own `defaultPool`
	// internally via its own closure, which a partial requireActual/override
	// mix can't intercept, so it would reach for a real (unmocked) SimplePool.
	resolveMlsRelays: jest.fn(async (pubkeyHexes: string[]) => {
		const { fetchDmRelays, DEFAULT_RELAYS } = jest.requireMock("../../components/Utils/NostrUtilsGlobal") as {
			fetchDmRelays: (hex: string) => Promise<string[]>;
			DEFAULT_RELAYS: string[];
		};
		const perPubkey = await Promise.all(pubkeyHexes.map((hex) => fetchDmRelays(hex)));
		return [...new Set([...perPubkey.flat(), ...DEFAULT_RELAYS])];
	}),
}));
jest.mock("../../components/Utils/relayScoring", () => ({
	// Identity ranking keeps the relay set deterministic for these tests (the
	// real ranking probes relays; that's covered in relayScoring.test.ts).
	rankRelays: jest.fn(async (_pool: unknown, relays: string[]) => relays),
}));
jest.mock("../../components/Utils/mlsInboxShared", () => ({
	getSharedInbox: jest.fn(),
	resetSharedInbox: jest.fn(),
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
} from "../../components/Utils/mlsTransport";
import { getSharedInbox } from "../../components/Utils/mlsInboxShared";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { fetchDmRelays } from "../../components/Utils/NostrUtilsGlobal";
import type { GroupListenerHandlers, WelcomeListenerHandlers } from "../../components/Utils/mlsInboxShared";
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

const makeHandlers = (): ChatSocketHandlers => ({
	onOpen: jest.fn(),
	onClose: jest.fn(),
	onHistory: jest.fn(),
	onMessage: jest.fn(),
	onError: jest.fn(),
});

// Captured from whatever the socket under test registers with the (mocked)
// shared inbox — mirrors what the real mlsInboxShared would route to.
let welcomeHandlers: WelcomeListenerHandlers | undefined;
let groupHandlersByGroupId: Map<string, GroupListenerHandlers>;
let registerGroupListener: jest.Mock;
let registerWelcomeListener: jest.Mock;
let refreshMock: jest.Mock;

beforeEach(() => {
	jest.clearAllMocks();
	// mlsEngineShared caches the engine + key-package-publish per nsec across
	// every open conversation (AD-65 M2 phase 4) -- reset it so each test's own
	// createEngine/publishKeyPackage mocks actually get exercised, instead of
	// silently reusing whatever a prior test's shared engine already resolved.
	resetSharedMlsEngine();

	welcomeHandlers = undefined;
	groupHandlersByGroupId = new Map();
	refreshMock = jest.fn(async () => {});
	registerGroupListener = jest.fn((mlsGroupId: string, handlers: GroupListenerHandlers) => {
		groupHandlersByGroupId.set(mlsGroupId, handlers);
		return jest.fn();
	});
	registerWelcomeListener = jest.fn((handlers: WelcomeListenerHandlers) => {
		welcomeHandlers = handlers;
		return jest.fn();
	});
	(getSharedInbox as jest.Mock).mockReturnValue({
		registerGroupListener,
		registerWelcomeListener,
		refresh: refreshMock,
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
	expect(fetchPeerKeyPackage).toHaveBeenCalledWith(
		"hexPEER",
		["wss://relay.one", "wss://default"],
		undefined,
		expect.any(Number),
	);
	expect(sendWelcome).toHaveBeenCalledWith(
		"welcome-json",
		"hexPEER",
		expect.any(Uint8Array),
		["wss://relay.one", "wss://default"],
	);
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
	expect(registerGroupListener).toHaveBeenCalledWith("group-1", expect.any(Object));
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

	expect(fetchPeerKeyPackage).toHaveBeenCalledWith(
		"hexPEER",
		["wss://peer-relay", "wss://default"],
		undefined,
		expect.any(Number),
	);
});

test("non-initiator (larger pubkey) waits and opens once its welcome's group membership is confirmed", async () => {
	const session = makeSession("zzz"); // own "zzz" > "hexPEER" => non-initiator
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(fetchPeerKeyPackage).not.toHaveBeenCalled();
	expect(handlers.onOpen).not.toHaveBeenCalled();

	// The shared inbox broadcasts every welcome to every registered listener —
	// acceptWelcomeIfMine confirms membership (own+peer) before accepting one
	// as its own, so the fake session must reflect the post-join group.
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "group-1", nostrGroupId: "ng1", name: "Direct message", memberPubkeys: ["zzz", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "group-1" });
	await flush();

	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
	expect(registerGroupListener).toHaveBeenCalledWith("group-1", expect.any(Object));
});

test("ignores a welcome for a group that isn't actually this peer's (belongs to a different open room-chat line)", async () => {
	// The shared inbox broadcasts onGroupJoined to every open line, not just
	// the one it's actually for — this is what stops a room-chat line from
	// reacting to a different line's welcome.
	const session = makeSession("zzz"); // non-initiator
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "someone-elses-group", nostrGroupId: "ng2", name: "x", memberPubkeys: ["zzz", "hexOTHERPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "someone-elses-group" });
	await flush();

	expect(handlers.onOpen).not.toHaveBeenCalled();
	expect(registerGroupListener).not.toHaveBeenCalled();
});

// SELF_PROMOTION_DELAY_MS is 3x KEY_PACKAGE_RETRY_MS (3_000) = 9_000, not exported --
// mirrored here rather than imported, matching this file's existing style of
// inlining HANDSHAKE_TIMEOUT_MS (60_000) as a literal.
const SELF_PROMOTION_DELAY_MS = 9_000;

test("non-initiator self-promotes after the backoff and fires MLS_HANDSHAKE_TIMEOUT once if the peer never appears", async () => {
	// Without self-promotion, a non-initiator whose peer never opens their own
	// chat would wait on the inbox forever with zero feedback and, before this
	// fix, could never deliver a message to a brand-new peer at all.
	jest.useFakeTimers();
	// Earlier tests in this file leave fetchPeerKeyPackage's mock defaulted to
	// resolving a fresh key package (no "Once" suffix) -- reset it explicitly,
	// matching this file's existing convention (e.g. the "send before ready"
	// test below does the same for the same reason.
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(null);
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz")); // non-initiator
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	await jest.advanceTimersByTimeAsync(0); // let setup settle
	expect(handlers.onError).not.toHaveBeenCalled();
	expect(fetchPeerKeyPackage).not.toHaveBeenCalled(); // still backing off

	// The 60s "still trying" signal is measured from when this side actually
	// starts trying (i.e. after the self-promotion backoff), not from
	// construction -- so the full wait here is backoff + timeout. Advanced in
	// KEY_PACKAGE_RETRY_MS-sized chunks (rather than one big jump) since a
	// single large advanceTimersByTimeAsync call doesn't reliably walk a
	// self-perpetuating chain of `await delay()`s inside an async loop --
	// unlike the heartbeat tests' single setInterval, which it handles fine.
	for (let i = 0; i < 25; i++) {
		await jest.advanceTimersByTimeAsync(3_000);
	}
	expect(fetchPeerKeyPackage).toHaveBeenCalled();
	expect(handlers.onError).toHaveBeenCalledWith("MLS_HANDSHAKE_TIMEOUT");
	expect(handlers.onError).toHaveBeenCalledTimes(1);

	for (let i = 0; i < 20; i++) {
		await jest.advanceTimersByTimeAsync(3_000); // one-shot: never fires again
	}
	expect(handlers.onError).toHaveBeenCalledTimes(1);

	jest.useRealTimers();
});

test("a welcome arriving during the self-promotion backoff prevents self-promotion entirely", async () => {
	jest.useFakeTimers();
	const session = makeSession("zzz"); // non-initiator
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await jest.advanceTimersByTimeAsync(0);

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "group-1", nostrGroupId: "ng1", name: "Direct message", memberPubkeys: ["zzz", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "group-1" }); // well before the 9s backoff elapses
	await jest.advanceTimersByTimeAsync(0);
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);

	await jest.advanceTimersByTimeAsync(SELF_PROMOTION_DELAY_MS + 60_000); // past backoff + what would've been the timeout
	expect(fetchPeerKeyPackage).not.toHaveBeenCalled(); // never became an active fetcher
	expect(handlers.onError).not.toHaveBeenCalled();

	jest.useRealTimers();
});

test("non-initiator self-promotes and successfully creates+welcomes once the peer's key package is available", async () => {
	jest.useFakeTimers();
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValueOnce(freshKp());
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz")); // non-initiator
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await jest.advanceTimersByTimeAsync(0);
	expect(fetchPeerKeyPackage).not.toHaveBeenCalled();

	await jest.advanceTimersByTimeAsync(SELF_PROMOTION_DELAY_MS);
	await jest.advanceTimersByTimeAsync(0); // flush the fetch/create/welcome chain

	expect(fetchPeerKeyPackage).toHaveBeenCalled();
	expect(sendWelcome).toHaveBeenCalled();
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);

	jest.useRealTimers();
});

test("a welcome arriving after self-promotion's fetch is in-flight aborts before creating a redundant group", async () => {
	jest.useFakeTimers();
	let resolveFetch!: (v: unknown) => void;
	(fetchPeerKeyPackage as jest.Mock).mockImplementationOnce(
		() => new Promise((resolve) => { resolveFetch = resolve; }),
	);
	const session = makeSession("zzz"); // non-initiator
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await jest.advanceTimersByTimeAsync(0);

	await jest.advanceTimersByTimeAsync(SELF_PROMOTION_DELAY_MS);
	await jest.advanceTimersByTimeAsync(0); // enters the loop, calls fetchPeerKeyPackage, awaits it

	// While the fetch is still pending, the true initiator's welcome lands.
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "group-1", nostrGroupId: "ng1", name: "Direct message", memberPubkeys: ["zzz", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "group-1" });
	await jest.advanceTimersByTimeAsync(0);
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);

	// Now the stale in-flight fetch resolves with a real key package -- the
	// pre-create re-check must see this.groupId is already set and bail.
	resolveFetch(freshKp());
	await jest.advanceTimersByTimeAsync(0);

	expect(session.createGroup).not.toHaveBeenCalled();
	expect(handlers.onOpen).toHaveBeenCalledTimes(1); // no duplicate open from a second group

	jest.useRealTimers();
});

test("close() during the self-promotion backoff prevents any fetch/create afterward", async () => {
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz")); // non-initiator
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await jest.advanceTimersByTimeAsync(0);

	socket.close();
	await jest.advanceTimersByTimeAsync(SELF_PROMOTION_DELAY_MS + 60_000);
	expect(fetchPeerKeyPackage).not.toHaveBeenCalled();
	expect(handlers.onError).not.toHaveBeenCalled();

	jest.useRealTimers();
});

test("maps an incoming MLS message to a ChatMessage", async () => {
	const session = makeSession("zzz");
	// Group already present at setup (as if restored from a snapshot) so the
	// socket becomes ready via the existing-group check, registering a group
	// listener we can then feed a message through directly.
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "group-1", nostrGroupId: "ng1", name: "Direct message", memberPubkeys: ["zzz", "hexPEER"] },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);
	await flush();

	const groupHandlers = groupHandlersByGroupId.get("group-1");
	expect(groupHandlers).toBeDefined();
	groupHandlers!.onMessage?.({ id: "evt1", sender: "hexPEER", content: "hi", tags: [], createdAt: 1700000000 });
	expect(handlers.onMessage).toHaveBeenCalledWith({
		id: "evt1",
		conversation_id: -1,
		sender_user_id: "hexPEER",
		body: "hi",
		created_at: new Date(1700000000 * 1000).toISOString(),
	});
});

test("send before the group is ready queues, then flushes on ready", async () => {
	const session = makeSession("aaa"); // initiator ("aaa" < "hexPEER")
	(createEngine as jest.Mock).mockResolvedValue(session);
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(null); // handshake stalls -> not ready
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	expect(handlers.onOpen).not.toHaveBeenCalled();
	expect(socket.send("queued")).toBe(true);
	expect(session.createMessage).not.toHaveBeenCalled();

	// Force readiness via the welcome path instead (as if a restored snapshot
	// or race let the peer's welcome arrive before our own initiator fetch).
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "group-1", nostrGroupId: "ng1", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "group-1" });
	await flush();

	// 4th arg is the real send-time captured in send(), not a fixed value.
	expect(session.createMessage).toHaveBeenCalledWith("group-1", "queued", "[]", expect.any(Number));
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
	expect(getSharedInbox).toHaveBeenCalled(); // only proceeds once the publish actually succeeded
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
	expect(getSharedInbox).not.toHaveBeenCalled();

	await jest.advanceTimersByTimeAsync(3000);
	await jest.advanceTimersByTimeAsync(0);

	expect(calls).toBe(2);
	expect(getSharedInbox).toHaveBeenCalled(); // second attempt succeeded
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
	expect(getSharedInbox).toHaveBeenCalled(); // and setup completed once relays resolved
	jest.useRealTimers();
});

test("close unregisters from the shared inbox and fires onClose", async () => {
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz"));
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	const unregisterWelcome = registerWelcomeListener.mock.results[0]?.value;
	socket.close();

	expect(handlers.onClose).toHaveBeenCalled();
	expect(unregisterWelcome).toHaveBeenCalled();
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
	// Each conversation registers its own welcome listener against the (shared,
	// mocked) inbox rather than opening a second real inbox.
	expect(registerWelcomeListener).toHaveBeenCalledTimes(2);
});

test("keeps its own key package fresh via a periodic heartbeat while the socket stays open", async () => {
	// Without this heartbeat, a tab left open (but with no *new* conversation
	// opened to re-trigger the lazy staleness check) has only a key package
	// that gets progressively staler on the relays -- eventually crossing
	// STALE_KEY_PACKAGE_MAX_AGE_S (180s) in the peer's eyes, deadlocking any
	// new handshake against this identity until reload.
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz")); // non-initiator; isolates from establishGroup retry noise
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers);

	await jest.advanceTimersByTimeAsync(0); // let setup's async steps settle (engine, relays, first publish)
	expect(publishKeyPackage).toHaveBeenCalledTimes(1);

	await jest.advanceTimersByTimeAsync(91_000); // past KEY_PACKAGE_REFRESH_MS (90s)
	expect(publishKeyPackage).toHaveBeenCalledTimes(2);

	await jest.advanceTimersByTimeAsync(91_000); // heartbeat keeps firing, not just once
	expect(publishKeyPackage).toHaveBeenCalledTimes(3);

	jest.useRealTimers();
});

test("close clears the key-package heartbeat so it doesn't keep publishing after teardown", async () => {
	jest.useFakeTimers();
	(createEngine as jest.Mock).mockResolvedValue(makeSession("zzz"));
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);

	await jest.advanceTimersByTimeAsync(0);
	expect(publishKeyPackage).toHaveBeenCalledTimes(1);

	socket.close();
	await jest.advanceTimersByTimeAsync(91_000);
	expect(publishKeyPackage).toHaveBeenCalledTimes(1); // no further calls once closed

	jest.useRealTimers();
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

test("resumeExisting: false (room-chat lines) ignores a prior group with this peer and starts a genuinely fresh one", async () => {
	// The actual bug this covers: a room-chat line reused whatever conversation
	// this pair last had (e.g. from an earlier, unrelated session), showing the
	// rejoining client their old history instead of starting empty.
	const session = makeSession("aaa"); // initiator ("aaa" < "hexPEER")
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-room-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	(fetchPeerKeyPackage as jest.Mock).mockResolvedValue(freshKp());
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers, { resumeExisting: false });
	await flush();

	expect(session.createGroup).toHaveBeenCalled(); // a brand new group was created, not skipped
	expect(session.getMessages).not.toHaveBeenCalled(); // no history replay at all
	expect(handlers.onHistory).not.toHaveBeenCalled();
});

test("resumeExisting: false non-initiator still accepts a genuinely new welcome (doesn't just refuse everything)", async () => {
	const session = makeSession("zzz"); // non-initiator
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers, { resumeExisting: false });
	await flush();

	expect(handlers.onOpen).not.toHaveBeenCalled(); // nothing to resume, correctly waiting

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "new-room-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["zzz", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "new-room-group" });
	await flush();

	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
	expect(handlers.onHistory).not.toHaveBeenCalled(); // still no history replay for a room line
});

test("welcome matching checks the SPECIFIC incoming group id, not just any group with matching membership", async () => {
	// The ambiguity bug: if an old, unrelated group already exists with the
	// exact same two members (exactly what happens once room lines start
	// fresh on every join), a membership-only search could match the OLD
	// group instead of validating the NEW one actually named in the event.
	const session = makeSession("zzz"); // non-initiator
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	new MlsChatSocket("npubPEER", handlers, { resumeExisting: false });
	await flush();

	// Two groups exist with identical membership — an old abandoned one and
	// the genuinely new one this welcome is actually for.
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-abandoned-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["zzz", "hexPEER"] },
		{ mlsGroupId: "genuinely-new-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["zzz", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "genuinely-new-group" });
	await flush();

	expect(handlers.onOpen).toHaveBeenCalledTimes(1);
	// If the old ambiguity bug were present, loadHistory (or a wrong groupId
	// entirely) would be pulled from the wrong group — here confirm the
	// socket is actually resolved against the exact new id, not silently
	// mismatched or rejected.
	expect(registerGroupListener).toHaveBeenCalledWith("genuinely-new-group", expect.any(Object));
});

test("does not resend a message whose publish already got a confirmed relay accept", async () => {
	// The abandoned-group flood bug: resendAbandonedMessages used to blindly re-publish the
	// ENTIRE group's history whenever a peer reconnects fresh (e.g. after a normal logout wiped
	// their own cache) -- flooding them with everything already delivered. Only genuinely
	// unconfirmed sends should ever be redelivered.
	const session = makeSession("aaa");
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();
	expect(handlers.onOpen).toHaveBeenCalledTimes(1);

	session.createMessage.mockResolvedValueOnce(JSON.stringify({ id: "evt-delivered" }));
	socket.send("already delivered");
	await flush();
	expect(sendGroupMessage).toHaveBeenCalledTimes(1); // confirmed accept (default mock resolves true)

	// The abandoned group's cache still has this message, with a matching event id.
	session.getMessages.mockResolvedValue([
		{ id: "evt-delivered", sender: "aaa", content: "already delivered", tags: [], createdAt: 1 },
	]);

	// Peer reconnects fresh -- a welcome for a different group id supersedes the old one.
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "new-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "new-group" });
	await flush();

	expect(session.getMessages).toHaveBeenCalledWith("old-group"); // resendAbandonedMessages did look
	expect(sendGroupMessage).toHaveBeenCalledTimes(1); // but nothing new was published
});

test("resends a message whose publish was rejected by all relays when its group is later abandoned", async () => {
	const session = makeSession("aaa");
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	session.createMessage.mockResolvedValueOnce(JSON.stringify({ id: "evt-lost" }));
	(sendGroupMessage as jest.Mock).mockResolvedValueOnce(false); // rejected by every relay
	socket.send("never got out");
	await flush();
	expect(handlers.onError).toHaveBeenCalledWith("PUBLISH_FAILED");

	session.getMessages.mockResolvedValue([
		{ id: "evt-lost", sender: "aaa", content: "never got out", tags: [], createdAt: 1 },
	]);

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "new-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "new-group" });
	await flush();
	await flush(); // resendAbandonedMessages's own loop still needs a tick past RESEND_THROTTLE_MS's setTimeout

	// The resend carries the message's ORIGINAL createdAt (1, from the fixture above), not the
	// resend time.
	expect(session.createMessage).toHaveBeenCalledWith("new-group", "never got out", "[]", 1);
});

test("loadHistory's carryover excludes an unconfirmed own message that resendAbandonedMessages already handles", async () => {
	// The duplicate-message bug: loadHistory used to carry over an abandoned group's messages
	// unfiltered, so an own message that never actually reached a relay would show up BOTH as
	// this untracked history copy AND as resendAbandonedMessages's real, successfully-resent
	// one. Only the peer's own message (never subject to unconfirmed-tracking) should carry over.
	const session = makeSession("aaa");
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	session.getMessages.mockImplementation(async (groupId: string) =>
		groupId === "old-group"
			? [
					{ id: "evt-lost", sender: "aaa", content: "never got out", tags: [], createdAt: 1 },
					{ id: "evt-peer", sender: "hexPEER", content: "hi from peer", tags: [], createdAt: 2 },
				]
			: [],
	);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	session.createMessage.mockResolvedValueOnce(JSON.stringify({ id: "evt-lost" }));
	(sendGroupMessage as jest.Mock).mockResolvedValueOnce(false); // rejected by every relay
	socket.send("never got out");
	await flush();

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "new-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "new-group" });
	await flush();
	await flush(); // resendAbandonedMessages's own loop still needs a tick past RESEND_THROTTLE_MS's setTimeout

	// The resend still happens (unaffected by this fix), carrying its original createdAt (1)...
	expect(session.createMessage).toHaveBeenCalledWith("new-group", "never got out", "[]", 1);
	// ...but the history carryover only surfaces the peer's message, not a second, untracked
	// copy of the same one already being resent.
	expect(handlers.onHistory).toHaveBeenLastCalledWith([
		{
			id: "evt-peer",
			conversation_id: -1,
			sender_user_id: "hexPEER",
			body: "hi from peer",
			created_at: new Date(2 * 1000).toISOString(),
		},
	]);
});

test("loadHistory excludes an unconfirmed own message even when it's already sitting in the CURRENT group (resend race)", async () => {
	// The permanent-duplicate bug: resendAbandonedMessages commits a resent message into the
	// NEW group's local store the instant createMessage runs, well before any relay
	// confirmation. loadHistory and resendAbandonedMessages fire concurrently and unawaited
	// from the same markReady call -- if loadHistory's own read of the CURRENT group lands in
	// that window, it used to surface the resend as an untracked, unconfirmed "history" entry.
	// useChat.ts's dedup then sees that id already present when the real echo later arrives and
	// never reconciles the still-"failed" optimistic bubble -- one permanently-stuck failed
	// bubble, plus a separate untracked "successful" one.
	const session = makeSession("aaa");
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	session.createMessage.mockResolvedValueOnce(JSON.stringify({ id: "evt-race" }));
	(sendGroupMessage as jest.Mock).mockResolvedValueOnce(false); // rejected -- still unconfirmed
	socket.send("still in flight");
	await flush();

	// Simulate the race: by the time loadHistory reads the NEW group, the not-yet-confirmed
	// resend is already sitting there locally, same as the old group's own record of it.
	session.getMessages.mockImplementation(async (groupId: string) =>
		groupId === "old-group" || groupId === "new-group"
			? [{ id: "evt-race", sender: "aaa", content: "still in flight", tags: [], createdAt: 1 }]
			: [],
	);

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "new-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "new-group" });
	await flush();
	await flush();

	// It's still correctly resent, carrying its original createdAt (1)...
	expect(session.createMessage).toHaveBeenCalledWith("new-group", "still in flight", "[]", 1);
	// ...but loadHistory never surfaced it from either bucket while unconfirmed.
	expect(handlers.onHistory).toHaveBeenLastCalledWith([]);
});

test("resends multiple unconfirmed messages in their original order, not getMessages' own (newest-first) order", async () => {
	// The reversed-order bug: the real engine's getMessages returns newest-first, but
	// resendAbandonedMessages used to republish in that same order -- landing the resent
	// copies in reverse of how the user actually sent them.
	const session = makeSession("aaa");
	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "old-group", nostrGroupId: "ng-old", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	(createEngine as jest.Mock).mockResolvedValue(session);
	const handlers = makeHandlers();
	const socket = new MlsChatSocket("npubPEER", handlers);
	await flush();

	(sendGroupMessage as jest.Mock).mockResolvedValue(false); // every original send fails
	session.createMessage
		.mockResolvedValueOnce(JSON.stringify({ id: "evt-1" }))
		.mockResolvedValueOnce(JSON.stringify({ id: "evt-2" }))
		.mockResolvedValueOnce(JSON.stringify({ id: "evt-3" }));
	socket.send("first");
	socket.send("second");
	socket.send("third");
	await flush();

	// Newest-first, as the real engine returns them -- the reverse of send order.
	session.getMessages.mockResolvedValue([
		{ id: "evt-3", sender: "aaa", content: "third", tags: [], createdAt: 3 },
		{ id: "evt-2", sender: "aaa", content: "second", tags: [], createdAt: 2 },
		{ id: "evt-1", sender: "aaa", content: "first", tags: [], createdAt: 1 },
	]);
	session.createMessage.mockResolvedValue(JSON.stringify({ id: "evt-resend" }));
	(sendGroupMessage as jest.Mock).mockResolvedValue(true); // resends succeed

	session.getGroups.mockResolvedValue([
		{ mlsGroupId: "new-group", nostrGroupId: "ng-new", name: "x", memberPubkeys: ["aaa", "hexPEER"] },
	]);
	welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "new-group" });
	// Real timers: the resend loop awaits RESEND_THROTTLE_MS (400ms) between each of 3 sends.
	await new Promise((r) => setTimeout(r, 1_400));

	const resendCalls = session.createMessage.mock.calls.filter(([groupId]) => groupId === "new-group");
	expect(resendCalls.map(([, text]) => text)).toEqual(["first", "second", "third"]);
}, 10_000);
