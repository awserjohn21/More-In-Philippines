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
});

describe("NostrDmSocket", () => {
	let capturedOnEvent: ((event: FakeWrapEvent) => void) | undefined;
	let capturedOnEose: (() => void) | undefined;
	const mockClose = jest.fn();

	beforeEach(() => {
		capturedOnEvent = undefined;
		capturedOnEose = undefined;
		mockGetNamespacedAccountInfo.mockReturnValue({ nsec: ownNsec, signerType: undefined });
		mockFetchDmRelays.mockResolvedValue(["wss://own.relay"]);
		mockSubscribeMany.mockImplementation((_relays, _filter, params) => {
			capturedOnEvent = params.onevent;
			capturedOnEose = params.oneose;
			return { close: mockClose };
		});
	});

	function open(handlers: Partial<ChatSocketHandlers>) {
		return new NostrDmSocket(peerNpub, {
			onOpen: jest.fn(),
			onClose: jest.fn(),
			onHistory: jest.fn(),
			onMessage: jest.fn(),
			onError: jest.fn(),
			...handlers,
		});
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
});
