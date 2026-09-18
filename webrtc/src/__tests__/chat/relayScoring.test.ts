import { measureRelayLatency, rankRelays, checkRelayHealth } from "../../components/Utils/relayScoring";

describe("relayScoring", () => {
	// Fake timers make the relative ordering of simulated latencies deterministic —
	// real setTimeout delays a few ms apart aren't reliably ordered under a loaded
	// test run (observed flakiness under the full suite, not in isolation).
	beforeEach(() => {
		jest.useFakeTimers();
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	function mockPool(latencies: Record<string, number | "error">) {
		const get = jest.fn(async (relays: string[]) => {
			const url = relays[0];
			const behavior = latencies[url];
			if (behavior === "error") {
				throw new Error("boom");
			}
			await new Promise((resolve) => setTimeout(resolve, behavior));
			return null;
		});
		// measureRelayLatency now probes reachability via ensureRelay first — it
		// throws for an unreachable relay (so it scores Infinity) and resolves
		// instantly for a reachable one (latency is still measured on `get`).
		const ensureRelay = jest.fn(async (url: string) => {
			if (latencies[url] === "error") {
				throw new Error("connect failed");
			}
			return {} as unknown;
		});
		return { get, ensureRelay } as unknown as import("nostr-tools").SimplePool;
	}

	describe("measureRelayLatency", () => {
		it("returns the elapsed time for a relay that responds", async () => {
			const pool = mockPool({ "wss://fast.relay": 5 });
			const resultPromise = measureRelayLatency(pool, "wss://fast.relay");
			await jest.advanceTimersByTimeAsync(5);
			expect(await resultPromise).toBe(5);
		});

		it("returns Infinity when the probe throws", async () => {
			const pool = mockPool({ "wss://broken.relay": "error" });
			const latency = await measureRelayLatency(pool, "wss://broken.relay");
			expect(latency).toBe(Infinity);
		});
	});

	describe("checkRelayHealth", () => {
		it("reports all relays as reachable when every probe succeeds", async () => {
			const pool = mockPool({ "wss://health-good1.relay": 5, "wss://health-good2.relay": 10 });
			const resultPromise = checkRelayHealth(pool, ["wss://health-good1.relay", "wss://health-good2.relay"]);
			await jest.advanceTimersByTimeAsync(10);
			expect(await resultPromise).toEqual({
				reachable: ["wss://health-good1.relay", "wss://health-good2.relay"],
				unreachable: [],
			});
		});

		it("reports all relays as unreachable when every probe fails", async () => {
			const pool = mockPool({ "wss://health-bad1.relay": "error", "wss://health-bad2.relay": "error" });
			const result = await checkRelayHealth(pool, ["wss://health-bad1.relay", "wss://health-bad2.relay"]);
			expect(result).toEqual({
				reachable: [],
				unreachable: ["wss://health-bad1.relay", "wss://health-bad2.relay"],
			});
		});

		it("splits a mixed list into reachable and unreachable buckets", async () => {
			const pool = mockPool({
				"wss://health-mixed-good.relay": 5,
				"wss://health-mixed-bad.relay": "error",
			});
			const resultPromise = checkRelayHealth(pool, ["wss://health-mixed-good.relay", "wss://health-mixed-bad.relay"]);
			await jest.advanceTimersByTimeAsync(5);
			expect(await resultPromise).toEqual({
				reachable: ["wss://health-mixed-good.relay"],
				unreachable: ["wss://health-mixed-bad.relay"],
			});
		});
	});

	describe("rankRelays", () => {
		it("sorts reachable relays ascending by latency and caps to maxCount", async () => {
			const pool = mockPool({
				"wss://r1.relay": 30,
				"wss://r2.relay": 5,
				"wss://r3.relay": 15,
				"wss://r4.relay": 25,
			});
			const rankedPromise = rankRelays(
				pool,
				["wss://r1.relay", "wss://r2.relay", "wss://r3.relay", "wss://r4.relay"],
				2,
				1,
			);
			await jest.advanceTimersByTimeAsync(30);
			expect(await rankedPromise).toEqual(["wss://r2.relay", "wss://r3.relay"]);
		});

		it("excludes unreachable relays from the ranking", async () => {
			const pool = mockPool({
				"wss://good1.relay": 10,
				"wss://bad.relay": "error",
				"wss://good2.relay": 20,
			});
			const rankedPromise = rankRelays(pool, ["wss://good1.relay", "wss://bad.relay", "wss://good2.relay"], 3, 1);
			await jest.advanceTimersByTimeAsync(20);
			expect(await rankedPromise).toEqual(["wss://good1.relay", "wss://good2.relay"]);
		});

		it("falls back to the full list when fewer than minReachable are reachable", async () => {
			const pool = mockPool({
				"wss://onlygood.relay": 10,
				"wss://bad1.relay": "error",
				"wss://bad2.relay": "error",
			});
			const urls = ["wss://onlygood.relay", "wss://bad1.relay", "wss://bad2.relay"];
			const rankedPromise = rankRelays(pool, urls, 3, 2);
			await jest.advanceTimersByTimeAsync(10);
			expect(await rankedPromise).toEqual(urls);
		});

		it("returns an empty list unchanged", async () => {
			const pool = mockPool({});
			const ranked = await rankRelays(pool, []);
			expect(ranked).toEqual([]);
		});

		it("does not re-measure a relay scored within the TTL window", async () => {
			const pool = mockPool({ "wss://cached.relay": 5 });
			const first = rankRelays(pool, ["wss://cached.relay"], 1, 1);
			await jest.advanceTimersByTimeAsync(5);
			await first;

			await rankRelays(pool, ["wss://cached.relay"], 1, 1);

			expect(pool.get).toHaveBeenCalledTimes(1);
		});
	});
});
