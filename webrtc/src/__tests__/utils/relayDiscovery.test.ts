/**
 * Relay-discovery resilience (`fetchDmRelays` -> the private `fetchRTagsForKind`).
 *
 * A single unreachable relay used to make discovery throw outright, which took
 * the whole MLS chat handshake down with it — `resolveMlsRelays` is gated on
 * this, so no key package was published, no group created and no welcome sent,
 * while the UI sat at "Connecting…" indefinitely.
 */

const connect = jest.fn();

jest.mock("nostr-tools", () => ({
	SimplePool: jest.fn(() => ({})),
	Relay: { connect: (url: string) => connect(url) },
	nip19: { decode: jest.fn() },
	kinds: {},
}));

// Bypass latency probing: these tests are about connect-failure fallback, not
// ranking. Returning the candidates verbatim keeps the order assertions honest.
jest.mock("../../components/Utils/relayScoring", () => ({
	rankRelays: jest.fn(async (_pool: unknown, urls: string[]) => urls),
}));

jest.mock("../../components/States/NostrStates", () => ({
	useNostrState: { getState: () => ({ relays: [], servers: [], serverType: "s3" }) },
	isRetiredRelay: () => false,
}));

jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(() => ({})),
}));

import { fetchDmRelays, DEFAULT_RELAYS, __resetDmRelayCache } from "../../components/Utils/NostrUtilsGlobal";

/** A relay that connects and serves one kind-10050 event carrying `rTags`. */
const relayServing = (rTags: string[]) => ({
	subscribe: (_filters: unknown, handlers: { onevent: (e: unknown) => void }) => {
		handlers.onevent({ tags: rTags.map((url) => ["r", url]) });
		return { close: jest.fn() };
	},
	close: jest.fn(),
});

/** A relay that connects, has no matching event, and says so with EOSE. */
const relayReportingNothing = () => ({
	subscribe: (_filters: unknown, handlers: { oneose?: () => void }) => {
		// A plain promise, not queueMicrotask: fake timers hold that back until the next tick.
		void Promise.resolve().then(() => handlers.oneose?.());
		return { close: jest.fn() };
	},
	close: jest.fn(),
});

/** A relay that connects but has no matching event (a brand-new account). */
const relayServingNothing = () => ({
	subscribe: () => ({ close: jest.fn() }),
	close: jest.fn(),
});

describe("relay discovery falls back across relays", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.useFakeTimers();
		__resetDmRelayCache(); // every test looks up the same pubkey
		sessionStorage.clear();
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it("skips an unreachable relay and uses the next one that connects", async () => {
		connect
			.mockRejectedValueOnce(new Error("connection failed"))
			.mockResolvedValueOnce(relayServing(["wss://discovered.relay"]));

		const result = await fetchDmRelays("abc123");

		expect(result).toEqual(["wss://discovered.relay"]);
		expect(connect).toHaveBeenNthCalledWith(1, DEFAULT_RELAYS[0]);
		expect(connect).toHaveBeenNthCalledWith(2, DEFAULT_RELAYS[1]);
	});

	it("returns [] instead of throwing when every relay is unreachable", async () => {
		connect.mockRejectedValue(new Error("connection failed"));

		// The pre-fix behavior: this rejected, and callers either retried forever
		// (MlsChatSocket) or died on an unhandled rejection (MlsPresence).
		await expect(fetchDmRelays("abc123")).resolves.toEqual([]);
		// Tried every candidate before giving up -- twice over, since fetchDmRelays
		// falls back from kind 10050 to kind 10002.
		expect(connect).toHaveBeenCalledTimes(DEFAULT_RELAYS.length * 2);
	});

	it("does not walk the remaining relays when one connects but has no event", async () => {
		// Latency guard: an account that never published a relay list is normal,
		// and retrying every relay would multiply the timeout by the relay count
		// on exactly the brand-new-account path that most needs to stay fast.
		connect.mockResolvedValue(relayServingNothing());

		const promise = fetchDmRelays("abc123");
		await jest.advanceTimersByTimeAsync(3_000); // kind 10050 lookup times out
		await jest.advanceTimersByTimeAsync(3_000); // kind 10002 fallback times out

		await expect(promise).resolves.toEqual([]);
		expect(connect).toHaveBeenCalledTimes(2); // one per kind, not one per relay
	});

	it("finishes as soon as the relay says it has no list, instead of waiting out the timer", async () => {
		// Most of our accounts never publish a relay list, so this is the common case: two
		// lookups that used to cost 3s each before every chat could open.
		connect.mockResolvedValue(relayReportingNothing());

		let result: string[] | undefined;
		void fetchDmRelays("abc123").then((r) => {
			result = r;
		});
		await jest.advanceTimersByTimeAsync(10); // far short of the 3s timer

		expect(result).toEqual([]);
		expect(connect).toHaveBeenCalledTimes(2);
	});
});
