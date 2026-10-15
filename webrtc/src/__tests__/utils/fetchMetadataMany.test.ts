/**
 * Batched kind-0 profile lookup. A roster of N lawyers used to fire N relay requests at once;
 * public relays refuse that ("too many concurrent REQs"), so the refused profiles stayed raw npubs.
 */

const querySync = jest.fn();
const rankRelays = jest.fn(async (...args: [unknown, string[], number?]) => args[1]);
const state = { relays: [] as string[], servers: [], serverType: "s3" };

jest.mock("nostr-tools", () => ({
	SimplePool: jest.fn(() => ({ querySync })),
	Relay: { connect: jest.fn() },
	nip19: { decode: jest.fn() },
	kinds: { Metadata: 0 },
}));

jest.mock("../../components/Utils/relayScoring", () => ({
	rankRelays: (...args: [unknown, string[], number?]) => rankRelays(...args),
}));

jest.mock("../../components/States/NostrStates", () => ({
	useNostrState: { getState: () => state },
	isRetiredRelay: () => false,
}));

jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(() => ({})),
}));

import {
	DEFAULT_RELAYS,
	fetchMetadataMany,
	profileRelays,
} from "../../components/Utils/NostrUtilsGlobal";
import { clearProfileCache, readProfile } from "../../components/Utils/nostrProfileCache";

const profileEvent = (pubkey: string, name: string, created_at: number) => ({
	pubkey,
	created_at,
	kind: 0,
	content: JSON.stringify({ display_name: name }),
});

describe("profileRelays", () => {
	afterEach(() => {
		state.relays = [];
	});

	it("is the defaults plus the user's own relays, without duplicates", () => {
		state.relays = ["wss://custom.relay", DEFAULT_RELAYS[0]];
		const list = profileRelays();
		expect(list).toEqual([...DEFAULT_RELAYS, "wss://custom.relay"]);
	});
});

describe("fetchMetadataMany", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		localStorage.clear();
		clearProfileCache();
		querySync.mockResolvedValue([]);
	});

	it("resolves every missing profile in one relay query, on every reachable relay", async () => {
		querySync.mockResolvedValue([profileEvent("a", "Ana", 1), profileEvent("b", "Ben", 1)]);

		const result = await fetchMetadataMany(["a", "b", "c"]);

		expect(querySync).toHaveBeenCalledTimes(1);
		expect(querySync.mock.calls[0][0]).toEqual(profileRelays());
		expect(querySync.mock.calls[0][1]).toEqual({ kinds: [0], authors: ["a", "b", "c"] });
		expect(rankRelays).toHaveBeenCalledWith(expect.anything(), profileRelays(), profileRelays().length);
		expect(result.get("a")?.display_name).toBe("Ana");
		expect(result.get("b")?.display_name).toBe("Ben");
		expect(result.has("c")).toBe(false);
	});

	it("keeps the newest profile per author, whatever order events arrive in", async () => {
		querySync.mockResolvedValue([profileEvent("a", "Newer", 20), profileEvent("a", "Older", 10)]);

		const result = await fetchMetadataMany(["a"]);

		expect(result.get("a")?.display_name).toBe("Newer");
	});

	it("does not ask the relays for a profile it already holds fresh", async () => {
		querySync.mockResolvedValueOnce([profileEvent("a", "Ana", 1)]);
		await fetchMetadataMany(["a"]);
		querySync.mockClear();

		const result = await fetchMetadataMany(["a"]);

		expect(querySync).not.toHaveBeenCalled();
		expect(result.get("a")?.display_name).toBe("Ana");
	});

	it("does not cache a miss, so a profile published later is found", async () => {
		await fetchMetadataMany(["a"]);
		expect(readProfile("a")).toBeNull();

		querySync.mockResolvedValueOnce([profileEvent("a", "Ana", 1)]);
		const result = await fetchMetadataMany(["a"]);

		expect(result.get("a")?.display_name).toBe("Ana");
	});

	it("skips malformed profile content instead of failing the batch", async () => {
		querySync.mockResolvedValue([
			{ pubkey: "a", created_at: 1, kind: 0, content: "not json" },
			profileEvent("b", "Ben", 1),
		]);

		const result = await fetchMetadataMany(["a", "b"]);

		expect(result.has("a")).toBe(false);
		expect(result.get("b")?.display_name).toBe("Ben");
	});
});
