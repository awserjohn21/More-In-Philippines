/**
 * nostr-tools pins an exact, ESM-only `@noble/curves@2.0.1` transitive
 * dependency. Plain Node 22+ loads it fine via its newer auto-ESM-detection,
 * but Jest's own CJS module loader can't — this is a test-toolchain gap
 * only (Vite bundles the real ESM fine for the actual app). Rather than
 * reworking Jest's transform pipeline for one test file, these are
 * lightweight, deterministic fakes for nostr-tools' crypto primitives —
 * they preserve nostrDmSocket.ts's real control flow (relay resolution,
 * EOSE bookkeeping, dedup, attribution, self-vs-peer handling, tag shape),
 * which is what this file actually needs to cover. The crypto primitives'
 * own correctness is nostr-tools' well-established responsibility, not
 * re-tested here.
 */
import { createHash, randomBytes } from "crypto";

const mockSubscribeMany = jest.fn();
const mockPublish = jest.fn();
const mockListConnectionStatus = jest.fn();
const mockGet = jest.fn(); // relayScoring.ts's latency probe (T4)

let wrapIdCounter = 0;
const fakeGetPublicKey = (sk: Uint8Array): string =>
	createHash("sha256").update(Buffer.from(sk)).digest("hex");

const fakeWrapEvent = (senderSk: Uint8Array, recipient: { publicKey: string }, message: string) => {
	wrapIdCounter += 1;
	const rumor = {
		id: `rumor${wrapIdCounter}`,
		pubkey: fakeGetPublicKey(senderSk),
		content: message,
		created_at: Math.ceil(Date.now() / 1000),
		tags: [],
	};
	return {
		id: `wrap${wrapIdCounter}`,
		kind: 1059,
		pubkey: fakeGetPublicKey(randomBytes(32)), // ephemeral, per NIP-59
		tags: [["p", recipient.publicKey]],
		content: JSON.stringify(rumor),
		created_at: rumor.created_at - 1000, // randomized per NIP-59; real code must never sort by this
	};
};

jest.mock("nostr-tools", () => ({
	SimplePool: jest.fn().mockImplementation(() => ({
		subscribeMany: mockSubscribeMany,
		publish: mockPublish,
		listConnectionStatus: mockListConnectionStatus,
		get: mockGet,
		// relayScoring's reachability probe (T4). Reachability in these tests is
		// still expressed through mockGet (a throw = unreachable), which
		// measureRelayLatency catches as Infinity, so this just needs to exist
		// and resolve.
		ensureRelay: jest.fn(async () => ({})),
	})),
	generateSecretKey: () => randomBytes(32),
	getPublicKey: fakeGetPublicKey,
	nip17: {
		wrapEvent: fakeWrapEvent,
		wrapManyEvents: (senderSk: Uint8Array, recipients: { publicKey: string }[], message: string) => [
			fakeWrapEvent(senderSk, { publicKey: fakeGetPublicKey(senderSk) }, message),
			...recipients.map((r) => fakeWrapEvent(senderSk, r, message)),
		],
		unwrapEvent: (wrap: { content: string }) => JSON.parse(wrap.content),
	},
	nip19: {
		decode: (bech: string) => {
			if (bech.startsWith("nsecFAKE:")) {
				return { type: "nsec", data: Buffer.from(bech.slice(9), "hex") };
			}
			if (bech.startsWith("npubFAKE:")) {
				return { type: "npub", data: bech.slice(9) };
			}
			throw new Error("invalid fake bech32");
		},
		npubEncode: (hex: string) => `npubFAKE:${hex}`,
		nsecEncode: (sk: Uint8Array) => `nsecFAKE:${Buffer.from(sk).toString("hex")}`,
	},
}));

// chatSocket.ts (a real, unmocked dependency here) imports config/api.ts, which uses Vite's
// `import.meta.env` — ESM-only syntax ts-jest's default CJS transform can't parse. Shimmed here
// rather than reworking the transform pipeline; nothing in this file needs real env values.
jest.mock("../../config/api", () => ({
	CHAT_WS_URL: "wss://test.invalid",
	CHAT_TRANSPORT: "nostr",
}));

jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(),
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => {
	const { nip19 } = jest.requireMock("nostr-tools") as {
		nip19: { decode: (bech: string) => { type: string; data: string | Uint8Array } };
	};
	return {
		convertToHex: (npub: string) => {
			try {
				const decoded = nip19.decode(npub);
				return decoded.type === "npub" ? decoded.data : null;
			} catch {
				return null;
			}
		},
		fetchDmRelays: jest.fn(),
		DEFAULT_RELAYS: ["wss://default.relay"],
	};
});

import { generateSecretKey, getPublicKey, nip17, nip19 } from "nostr-tools";
import { NostrDmSocket, sendNostrDm } from "../../components/Utils/nostrDmSocket";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { fetchDmRelays } from "../../components/Utils/NostrUtilsGlobal";
import type { ChatMessage, ChatSocketHandlers } from "../../components/Utils/chatSocket";

interface FakeWrapEvent {
	id: string;
	kind: number;
	pubkey: string;
	tags: string[][];
	content: string;
	created_at: number;
}

const mockGetNamespacedAccountInfo = getNamespacedAccountInfo as jest.MockedFunction<
	typeof getNamespacedAccountInfo
>;
const mockFetchDmRelays = fetchDmRelays as jest.MockedFunction<typeof fetchDmRelays>;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const ownSk = generateSecretKey();
const ownPubkeyHex = getPublicKey(ownSk);
const ownNsec = nip19.nsecEncode(ownSk);

const peerSk = generateSecretKey();
const peerPubkeyHex = getPublicKey(peerSk);
const peerNpub = nip19.npubEncode(peerPubkeyHex);

const strangerSk = generateSecretKey();

describe("sendNostrDm", () => {
	beforeEach(() => {
		mockGetNamespacedAccountInfo.mockReturnValue({ nsec: ownNsec, signerType: undefined });
		mockFetchDmRelays.mockImplementation(async (pubkeyHex: string) =>
			pubkeyHex === peerPubkeyHex ? ["wss://peer.relay"] : ["wss://own.relay"],
		);
		mockPublish.mockReturnValue([Promise.resolve("accepted")]);
		mockGet.mockResolvedValue(null); // relayScoring.ts's latency probe (T4) — single-relay lists always fall back to the full list regardless
	});

	it("publishes a peer-addressed wrap to the peer's relays and a self-addressed copy to own relays", async () => {
		const ok = await sendNostrDm(peerNpub, "hello");
		expect(ok).toBe(true);

		expect(mockPublish).toHaveBeenCalledWith(
			["wss://peer.relay"],
			expect.objectContaining({ kind: 1059, tags: [["p", peerPubkeyHex]] }),
		);
		expect(mockPublish).toHaveBeenCalledWith(
			["wss://own.relay"],
			expect.objectContaining({ kind: 1059, tags: [["p", ownPubkeyHex]] }),
		);
	});

	it("returns false for a NIP-07 signer without publishing anything", async () => {
		mockGetNamespacedAccountInfo.mockReturnValue({ signerType: "nip-07" });
		const ok = await sendNostrDm(peerNpub, "hello");
		expect(ok).toBe(false);
		expect(mockPublish).not.toHaveBeenCalled();
	});

	it("returns false when every peer-relay publish fails (T3 — used to return true on mere attempt)", async () => {
		mockPublish.mockImplementation((relays: string[]) =>
			relays.map(() => Promise.resolve("connection failure: timed out")),
		);
		const ok = await sendNostrDm(peerNpub, "hello");
		expect(ok).toBe(false);
	});

	it("returns true if at least one peer-relay publish succeeds, even if others fail", async () => {
		mockFetchDmRelays.mockImplementation(async (pubkeyHex: string) =>
			pubkeyHex === peerPubkeyHex ? ["wss://peer-a.relay", "wss://peer-b.relay"] : ["wss://own.relay"],
		);
		mockPublish.mockImplementation((relays: string[]) =>
			relays.map((r) => (r === "wss://peer-b.relay" ? Promise.resolve("connection failure: down") : Promise.resolve("accepted"))),
		);
		const ok = await sendNostrDm(peerNpub, "hello");
		expect(ok).toBe(true);
	});

	it("returns false when the peer-relay publish rejects outright", async () => {
		mockPublish.mockImplementation((relays: string[], event: unknown) =>
			relays.map(() =>
				event && (event as { tags: string[][] }).tags[0][1] === peerPubkeyHex
					? Promise.reject(new Error("publish timed out"))
					: Promise.resolve("accepted"),
			),
		);
		const ok = await sendNostrDm(peerNpub, "hello");
		expect(ok).toBe(false);
	});
});

describe("NostrDmSocket", () => {
	let capturedOnEvent: ((event: FakeWrapEvent) => void) | undefined;
	let capturedOnEose: (() => void) | undefined;
	const mockClose = jest.fn();
	let instances: NostrDmSocket[] = [];

	beforeEach(() => {
		capturedOnEvent = undefined;
		capturedOnEose = undefined;
		instances = [];
		mockGetNamespacedAccountInfo.mockReturnValue({ nsec: ownNsec, signerType: undefined });
		mockFetchDmRelays.mockResolvedValue(["wss://own.relay"]);
		mockListConnectionStatus.mockReturnValue(new Map());
		mockGet.mockResolvedValue(null); // relayScoring.ts's latency probe (T4) — single-relay lists always fall back to the full list regardless
		mockSubscribeMany.mockImplementation((_relays, _filter, params) => {
			capturedOnEvent = params.onevent;
			capturedOnEose = params.oneose;
			return { close: mockClose };
		});
	});

	// The connectivity poll (T3) is a repeating setInterval — always close every
	// created instance so it doesn't keep firing past the test that created it.
	afterEach(() => {
		instances.forEach((s) => s.close());
	});

	function open(handlers: Partial<ChatSocketHandlers>) {
		const socket = new NostrDmSocket(peerNpub, {
			onOpen: jest.fn(),
			onClose: jest.fn(),
			onHistory: jest.fn(),
			onMessage: jest.fn(),
			onError: jest.fn(),
			...handlers,
		});
		instances.push(socket);
		return socket;
	}

	it("subscribes with a kind-1059 filter tagged to my own pubkey", async () => {
		open({});
		await flush();

		expect(mockSubscribeMany).toHaveBeenCalledWith(
			["wss://own.relay"],
			{ kinds: [1059], "#p": [ownPubkeyHex] },
			expect.anything(),
		);
	});

	it("unwraps and attributes a message from the peer using the rumor's real created_at", async () => {
		const onHistory = jest.fn();
		open({ onHistory });
		await flush();

		const wrap = nip17.wrapEvent(peerSk, { publicKey: ownPubkeyHex }, "hi there");
		capturedOnEvent!(wrap);
		capturedOnEose!();

		expect(onHistory).toHaveBeenCalledTimes(1);
		const [history] = onHistory.mock.calls[0];
		expect(history).toHaveLength(1);
		expect(history[0]).toMatchObject({ body: "hi there", sender_user_id: peerPubkeyHex });
		// The rumor's real created_at should be "now", not the wrap's randomized (older) timestamp.
		expect(Date.now() - new Date(history[0].created_at).getTime()).toBeLessThan(5_000);
	});

	it("accepts a self-addressed echo of my own sent message", async () => {
		const onHistory = jest.fn();
		open({ onHistory });
		await flush();

		const selfWrap = nip17.wrapEvent(ownSk, { publicKey: ownPubkeyHex }, "my own message");
		capturedOnEvent!(selfWrap);
		capturedOnEose!();

		expect(onHistory).toHaveBeenCalledTimes(1);
		expect(onHistory.mock.calls[0][0]).toEqual([
			expect.objectContaining({ body: "my own message", sender_user_id: ownPubkeyHex }),
		]);
	});

	it("drops wraps from an unexpected sender", async () => {
		const onHistory = jest.fn();
		open({ onHistory });
		await flush();

		const strangerWrap = nip17.wrapEvent(strangerSk, { publicKey: ownPubkeyHex }, "not for this conversation");
		capturedOnEvent!(strangerWrap);
		capturedOnEose!();

		expect(onHistory).toHaveBeenCalledWith([]);
	});

	it("dedupes the same wrap arriving from multiple relays", async () => {
		const onMessage = jest.fn();
		open({ onMessage });
		await flush();
		capturedOnEose!(); // flip to live before the duplicate arrives

		const wrap = nip17.wrapEvent(peerSk, { publicKey: ownPubkeyHex }, "dup me");
		capturedOnEvent!(wrap);
		capturedOnEvent!(wrap); // same wrap object, simulating a second relay in the fan-out

		expect(onMessage).toHaveBeenCalledTimes(1);
	});

	it("splits history (before EOSE) from live messages (after EOSE)", async () => {
		const onHistory = jest.fn();
		const onMessage = jest.fn();
		open({ onHistory, onMessage });
		await flush();

		const first = nip17.wrapEvent(peerSk, { publicKey: ownPubkeyHex }, "first");
		const second = nip17.wrapEvent(peerSk, { publicKey: ownPubkeyHex }, "second");
		capturedOnEvent!(first);
		capturedOnEvent!(second);
		capturedOnEose!();
		const third = nip17.wrapEvent(peerSk, { publicKey: ownPubkeyHex }, "third");
		capturedOnEvent!(third);

		expect(onHistory).toHaveBeenCalledTimes(1);
		expect(onHistory.mock.calls[0][0].map((m: ChatMessage) => m.body)).toEqual(["first", "second"]);
		expect(onMessage).toHaveBeenCalledTimes(1);
		expect(onMessage.mock.calls[0][0]).toMatchObject({ body: "third" });
	});

	it("never touches the pool for a NIP-07 signer", async () => {
		mockGetNamespacedAccountInfo.mockReturnValue({ signerType: "nip-07" });
		const onError = jest.fn();
		open({ onError });
		await flush();

		expect(onError).toHaveBeenCalledWith("NIP07_UNSUPPORTED");
		expect(mockSubscribeMany).not.toHaveBeenCalled();
		expect(mockPublish).not.toHaveBeenCalled();
	});

	it("close() unsubscribes", async () => {
		const socket = open({});
		await flush();

		socket.close();
		expect(mockClose).toHaveBeenCalled();
	});

	it("send() surfaces a total publish failure via onError instead of staying silent (T3)", async () => {
		mockPublish.mockReturnValue([Promise.resolve("connection failure: timed out")]);
		const onError = jest.fn();
		const socket = open({ onError });
		await flush();

		socket.send("hello");
		await flush();

		expect(onError).toHaveBeenCalledWith("PUBLISH_FAILED");
	});

	describe("relay selection by latency (T4)", () => {
		// Fake timers make the relative ordering of the mock probe's simulated
		// latencies deterministic — real setTimeout delays close enough together
		// (a few ms apart) are not reliably ordered under a loaded test run.
		beforeEach(() => {
			jest.useFakeTimers();
		});

		afterEach(() => {
			jest.useRealTimers();
		});

		it("caps subscribe to the top-3 fastest reachable relays when more are configured", async () => {
			mockFetchDmRelays.mockResolvedValue([
				"wss://t4-a.relay",
				"wss://t4-b.relay",
				"wss://t4-c.relay",
				"wss://t4-d.relay",
				"wss://t4-e.relay",
			]);
			const latencyMs: Record<string, number> = {
				"wss://t4-a.relay": 50,
				"wss://t4-b.relay": 5,
				"wss://t4-c.relay": 30,
				"wss://t4-d.relay": 10,
				"wss://t4-e.relay": 40,
			};
			mockGet.mockImplementation(async (relays: string[]) => {
				await new Promise((resolve) => setTimeout(resolve, latencyMs[relays[0]]));
				return null;
			});

			open({});
			await jest.advanceTimersByTimeAsync(100);

			expect(mockSubscribeMany).toHaveBeenCalledWith(
				["wss://t4-b.relay", "wss://t4-d.relay", "wss://t4-c.relay"],
				expect.anything(),
				expect.anything(),
			);
		});

		it("widens back to the full list when fewer than 2 relays are reachable", async () => {
			mockFetchDmRelays.mockResolvedValue(["wss://t4f-a.relay", "wss://t4f-b.relay", "wss://t4f-c.relay"]);
			mockGet.mockImplementation(async (relays: string[]) => {
				if (relays[0] === "wss://t4f-a.relay") {
					return null; // only one of three reachable
				}
				throw new Error("unreachable");
			});

			open({});
			await jest.advanceTimersByTimeAsync(100);

			expect(mockSubscribeMany).toHaveBeenCalledWith(
				["wss://t4f-a.relay", "wss://t4f-b.relay", "wss://t4f-c.relay"],
				expect.anything(),
				expect.anything(),
			);
		});
	});

	describe("connectivity polling (T3)", () => {
		// resolveRelays() now also awaits rankRelays()'s latency probes (T4),
		// which added a few more microtask hops than a couple of plain
		// `await Promise.resolve()` calls can flush under fake timers.
		const flushMicrotasks = async () => {
			for (let i = 0; i < 10; i++) {
				await Promise.resolve();
			}
		};

		beforeEach(() => {
			jest.useFakeTimers();
		});

		afterEach(() => {
			jest.useRealTimers();
		});

		it("fires onClose on disconnect and onOpen+onReconnected on reconnect", async () => {
			const onOpen = jest.fn();
			const onClose = jest.fn();
			const onReconnected = jest.fn();
			open({ onOpen, onClose, onReconnected });
			await flushMicrotasks();

			expect(onOpen).toHaveBeenCalledTimes(1); // initial open from subscribe()

			mockListConnectionStatus.mockReturnValue(new Map([["wss://own.relay", false]]));
			jest.advanceTimersByTime(3_000);
			expect(onClose).toHaveBeenCalledTimes(1);
			expect(onReconnected).not.toHaveBeenCalled();

			mockListConnectionStatus.mockReturnValue(new Map([["wss://own.relay", true]]));
			jest.advanceTimersByTime(3_000);
			expect(onOpen).toHaveBeenCalledTimes(2);
			expect(onReconnected).toHaveBeenCalledTimes(1);
		});

		it("does not repeatedly fire onClose while connectivity stays down", async () => {
			const onClose = jest.fn();
			open({ onClose });
			await flushMicrotasks();

			mockListConnectionStatus.mockReturnValue(new Map([["wss://own.relay", false]]));
			jest.advanceTimersByTime(3_000);
			jest.advanceTimersByTime(3_000);
			jest.advanceTimersByTime(3_000);

			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});
});
