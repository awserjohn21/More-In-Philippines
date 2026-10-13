// Relay-list discovery gates every 1:1 chat open (resolveMlsRelays). An account with no
// published list waits out two 3s lookups, so repeating it on every open cost ~6s each time.

type SubHandlers = { onevent: (e: { tags: string[][] }) => void };

const connect = jest.fn();
const rankRelays = jest.fn(async (_pool: unknown, urls: string[]) => urls);

jest.mock("nostr-tools", () => {
	const actual = jest.requireActual("nostr-tools");
	return { ...actual, Relay: { connect: (...args: unknown[]) => connect(...args) } };
});

jest.mock("../../components/Utils/relayScoring", () => ({
	rankRelays: (...args: [unknown, string[]]) => rankRelays(...args),
}));

import { fetchDmRelays, __resetDmRelayCache } from "../../components/Utils/NostrUtilsGlobal";

/** A relay that answers with `rTags` as a kind-10050 list, or never answers when null. */
const relayAnswering = (rTags: string[] | null) => ({
	subscribe: (_filters: unknown, handlers: SubHandlers) => {
		if (rTags) queueMicrotask(() => handlers.onevent({ tags: rTags.map((url) => ["r", url]) }));
		return { close: jest.fn() };
	},
	close: jest.fn(),
});

describe("fetchDmRelays caching", () => {
	beforeEach(() => {
		__resetDmRelayCache();
		sessionStorage.clear();
		connect.mockReset();
	});
	afterEach(() => jest.useRealTimers());

	test("a second lookup for the same pubkey within the TTL reuses the first", async () => {
		connect.mockResolvedValue(relayAnswering(["wss://dm.example"]));

		expect(await fetchDmRelays("aa")).toEqual(["wss://dm.example"]);
		expect(await fetchDmRelays("aa")).toEqual(["wss://dm.example"]);
		expect(connect).toHaveBeenCalledTimes(1);
	});

	test("concurrent lookups for the same pubkey share one request", async () => {
		connect.mockResolvedValue(relayAnswering(["wss://dm.example"]));

		const [a, b] = await Promise.all([fetchDmRelays("aa"), fetchDmRelays("aa")]);
		expect(a).toEqual(["wss://dm.example"]);
		expect(b).toEqual(["wss://dm.example"]);
		expect(connect).toHaveBeenCalledTimes(1);
	});

	test("an account with no published list is cached too, so it doesn't wait the timeouts again", async () => {
		jest.useFakeTimers();
		connect.mockResolvedValue(relayAnswering(null));

		const first = fetchDmRelays("bb");
		await jest.advanceTimersByTimeAsync(7_000); // both 3s lookups time out
		expect(await first).toEqual([]);
		const callsAfterFirst = connect.mock.calls.length;

		let second: string[] | undefined;
		void fetchDmRelays("bb").then((r) => {
			second = r;
		});
		await jest.advanceTimersByTimeAsync(0); // no time passes
		expect(second).toEqual([]);
		expect(connect).toHaveBeenCalledTimes(callsAfterFirst);
	});

	test("an entry older than the TTL is looked up again", async () => {
		jest.useFakeTimers();
		connect.mockResolvedValue(relayAnswering(["wss://old.example"]));
		const first = fetchDmRelays("cc");
		await jest.advanceTimersByTimeAsync(0);
		expect(await first).toEqual(["wss://old.example"]);

		jest.setSystemTime(Date.now() + 11 * 60_000);
		connect.mockResolvedValue(relayAnswering(["wss://new.example"]));
		const second = fetchDmRelays("cc");
		await jest.advanceTimersByTimeAsync(0);
		expect(await second).toEqual(["wss://new.example"]);
		expect(connect).toHaveBeenCalledTimes(2);
	});

	test("a lookup that throws is not cached, so the next call retries", async () => {
		rankRelays.mockRejectedValueOnce(new Error("probe failed"));
		connect.mockResolvedValue(relayAnswering(["wss://dm.example"]));

		await expect(fetchDmRelays("ee")).rejects.toThrow("probe failed");
		expect(await fetchDmRelays("ee")).toEqual(["wss://dm.example"]);
	});

	test("different pubkeys are looked up separately", async () => {
		connect.mockResolvedValue(relayAnswering(["wss://dm.example"]));

		await fetchDmRelays("aa");
		await fetchDmRelays("dd");
		expect(connect).toHaveBeenCalledTimes(2);
	});

	// A reload empties memory but not session storage, so the list survives it.
	test("a reload within ten minutes reuses the list without looking it up again", async () => {
		connect.mockResolvedValue(relayAnswering(["wss://dm.example"]));
		expect(await fetchDmRelays("aa")).toEqual(["wss://dm.example"]);

		__resetDmRelayCache();
		expect(await fetchDmRelays("aa")).toEqual(["wss://dm.example"]);
		expect(connect).toHaveBeenCalledTimes(1);
	});

	test("after a reload, a list older than ten minutes is looked up again", async () => {
		jest.useFakeTimers();
		connect.mockResolvedValue(relayAnswering(["wss://old.example"]));
		const first = fetchDmRelays("cc");
		await jest.advanceTimersByTimeAsync(0);
		expect(await first).toEqual(["wss://old.example"]);

		__resetDmRelayCache();
		jest.setSystemTime(Date.now() + 11 * 60_000);
		connect.mockResolvedValue(relayAnswering(["wss://new.example"]));
		const second = fetchDmRelays("cc");
		await jest.advanceTimersByTimeAsync(0);
		expect(await second).toEqual(["wss://new.example"]);
		expect(connect).toHaveBeenCalledTimes(2);
	});

	test("blocked storage still returns the looked-up list", async () => {
		const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		try {
			connect.mockResolvedValue(relayAnswering(["wss://dm.example"]));
			expect(await fetchDmRelays("ff")).toEqual(["wss://dm.example"]);
		} finally {
			getItem.mockRestore();
			setItem.mockRestore();
		}
	});
});
