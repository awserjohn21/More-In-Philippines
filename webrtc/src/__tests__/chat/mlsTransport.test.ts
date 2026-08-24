/**
 * mlsTransport tests for the handshake-speed fixes:
 *  - fetchPeerKeyPackage short-circuits the moment a fresh-enough key package
 *    arrives instead of always waiting out EOSE_TIMEOUT_MS.
 *  - the publish helpers cap each per-relay publish so one never-settling
 *    (dead) relay can't stall the whole fan-out.
 *
 * nostr-tools is mocked only enough for the module to load; every function
 * under test takes an injected `RelayPool`, so the real SimplePool is never
 * exercised here.
 */
jest.mock("nostr-tools", () => ({
	SimplePool: class {},
	nip59: { wrapEvent: jest.fn((rumor: unknown) => ({ ...(rumor as object), kind: 1059 })) },
}));

import { fetchPeerKeyPackage, publishKeyPackage, type RelayPool } from "../../components/Utils/mlsTransport";
import type { MlsSession } from "../../components/Utils/mlsEngine";
import type { Event as NostrEvent } from "nostr-tools";

const kpEvent = (createdAtSec: number, id = "kp"): NostrEvent =>
	({ id, kind: 30443, created_at: createdAtSec, tags: [], content: "", pubkey: "peerhex", sig: "" }) as unknown as NostrEvent;

describe("fetchPeerKeyPackage short-circuit", () => {
	afterEach(() => jest.useRealTimers());

	test("resolves immediately when a fresh-enough package arrives, without waiting the EOSE timeout", async () => {
		jest.useFakeTimers();
		const nowSec = Math.floor(Date.now() / 1000);
		let deliver: (e: NostrEvent) => void = () => {};
		const close = jest.fn();
		const pool: RelayPool = {
			publish: () => [],
			subscribeMany: (_relays, _filter, handlers) => {
				deliver = handlers.onevent;
				return { close };
			},
		};

		const p = fetchPeerKeyPackage("peerhex", ["wss://r"], pool, nowSec - 60);
		deliver(kpEvent(nowSec)); // fresh (>= minCreatedAtSec)

		// No timer advance: if it only resolved via the 4s EOSE fallback this
		// would hang. It resolves off the fresh event instead.
		const result = await p;
		expect(result).not.toBeNull();
		expect(result?.createdAt).toBe(nowSec);
	});

	test("does NOT short-circuit on a stale package — waits out the timeout and still returns the newest seen", async () => {
		jest.useFakeTimers();
		const nowSec = Math.floor(Date.now() / 1000);
		let deliver: (e: NostrEvent) => void = () => {};
		const pool: RelayPool = {
			publish: () => [],
			subscribeMany: (_relays, _filter, handlers) => {
				deliver = handlers.onevent;
				return { close: jest.fn() };
			},
		};

		const p = fetchPeerKeyPackage("peerhex", ["wss://r"], pool, nowSec - 60);
		deliver(kpEvent(nowSec - 9999, "old")); // stale — must not resolve early

		let resolved = false;
		void p.then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false); // still waiting, not short-circuited

		await jest.advanceTimersByTimeAsync(4000); // EOSE_TIMEOUT_MS fallback
		const result = await p;
		expect(result?.createdAt).toBe(nowSec - 9999); // returns the newest it saw
	});
});

describe("publish per-relay timeout", () => {
	afterEach(() => jest.useRealTimers());

	const session = {
		createKeyPackage: jest.fn(async () => JSON.stringify(kpEvent(1))),
	} as unknown as MlsSession;

	test("resolves within the timeout when one relay never settles, as long as another accepts", async () => {
		jest.useFakeTimers();
		const pool: RelayPool = {
			publish: () => [
				Promise.resolve("ok"), // a reachable relay accepts
				new Promise<string>(() => {}), // a dead relay that never settles
			],
			subscribeMany: () => ({ close: jest.fn() }),
		};

		const resultP = publishKeyPackage(session, ["wss://good", "wss://dead"], pool);
		// Without the per-relay cap, Promise.all would hang forever on the dead
		// relay. Advancing past PUBLISH_RELAY_TIMEOUT_MS lets it settle.
		await jest.advanceTimersByTimeAsync(5000);
		expect(await resultP).toBe(true);
	});

	test("returns false when every relay fails, without hanging on a dead one", async () => {
		jest.useFakeTimers();
		const pool: RelayPool = {
			publish: () => [
				Promise.resolve("connection failure: refused"), // rejected by convention
				new Promise<string>(() => {}), // dead
			],
			subscribeMany: () => ({ close: jest.fn() }),
		};

		const resultP = publishKeyPackage(session, ["wss://a", "wss://dead"], pool);
		await jest.advanceTimersByTimeAsync(5000);
		expect(await resultP).toBe(false);
	});
});
