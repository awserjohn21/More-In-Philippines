/**
 * mlsTransport tests for the handshake-speed fixes:
 *  - fetchPeerKeyPackage resolves shortly after a fresh-enough key package
 *    arrives instead of always waiting out EOSE_TIMEOUT_MS, but waits out a
 *    short settle window first (KEY_PACKAGE_SETTLE_MS) rather than trusting
 *    the very first arrival — a genuinely newer package still in flight on
 *    another relay gets a chance to overtake it within that window. This
 *    matters most right after a peer's logout/relogin: their stale
 *    pre-logout package can still be "fresh enough" and arrive first, even
 *    though its private key material no longer exists on their new engine.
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

import { fetchPeerKeyPackage, publishKeyPackage, sendGroupMessage, type RelayPool } from "../../components/Utils/mlsTransport";
import type { MlsSession } from "../../components/Utils/mlsEngine";
import type { Event as NostrEvent } from "nostr-tools";

const kpEvent = (createdAtSec: number, id = "kp"): NostrEvent =>
	({ id, kind: 30443, created_at: createdAtSec, tags: [], content: "", pubkey: "peerhex", sig: "" }) as unknown as NostrEvent;

describe("fetchPeerKeyPackage short-circuit", () => {
	afterEach(() => jest.useRealTimers());

	test("resolves after the settle window once a fresh-enough package arrives, without waiting the full EOSE timeout", async () => {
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

		let resolved = false;
		void p.then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false); // doesn't trust the very first arrival immediately

		await jest.advanceTimersByTimeAsync(700); // KEY_PACKAGE_SETTLE_MS, well under the 4s EOSE fallback
		const result = await p;
		expect(result).not.toBeNull();
		expect(result?.createdAt).toBe(nowSec);
	});

	test("a genuinely newer package arriving during the settle window overrides an earlier fresh-enough one", async () => {
		// This is the exact logout/relogin race: a peer's stale pre-logout key
		// package can still pass the freshness bar and arrive first, while their
		// brand-new post-relogin package is still propagating. The settle window
		// must let the newer one win instead of committing to whichever arrived
		// first.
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
		deliver(kpEvent(nowSec - 30, "stale-pre-logout")); // fresh enough, arrives first
		await jest.advanceTimersByTimeAsync(300); // still inside the settle window
		deliver(kpEvent(nowSec, "fresh-post-relogin")); // the genuinely newest one lands late

		await jest.advanceTimersByTimeAsync(700); // KEY_PACKAGE_SETTLE_MS, re-armed by the newer event
		const result = await p;
		expect(result?.createdAt).toBe(nowSec);
		expect(result?.eventJson).toContain("fresh-post-relogin");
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

describe("sendGroupMessage returns on the first accept", () => {
	afterEach(() => jest.useRealTimers());

	const messageJson = JSON.stringify({ id: "m", kind: 445, tags: [], content: "", pubkey: "me", sig: "", created_at: 1 });

	test("resolves true as soon as one relay accepts, without waiting on a dead one", async () => {
		// The sender's "Sending…" caption waits on this. Waiting for every relay
		// held it up to the full per-relay timeout while the recipient, served by
		// the fast relay, already had the message.
		jest.useFakeTimers();
		const pool: RelayPool = {
			publish: () => [Promise.resolve("ok"), new Promise<string>(() => {})],
			subscribeMany: () => ({ close: jest.fn() }),
		};

		let result: boolean | undefined;
		void sendGroupMessage(messageJson, ["wss://good", "wss://dead"], pool).then((ok) => {
			result = ok;
		});
		await jest.advanceTimersByTimeAsync(0); // no time passes at all
		expect(result).toBe(true);
	});

	test("resolves false only once every relay has failed", async () => {
		jest.useFakeTimers();
		const pool: RelayPool = {
			publish: () => [Promise.resolve("connection failure: refused"), new Promise<string>(() => {})],
			subscribeMany: () => ({ close: jest.fn() }),
		};

		let result: boolean | undefined;
		void sendGroupMessage(messageJson, ["wss://a", "wss://dead"], pool).then((ok) => {
			result = ok;
		});
		await jest.advanceTimersByTimeAsync(0);
		expect(result).toBeUndefined(); // the dead relay might still accept

		await jest.advanceTimersByTimeAsync(5000); // past PUBLISH_RELAY_TIMEOUT_MS
		expect(result).toBe(false);
	});
});
