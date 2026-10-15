// One chat tab per account. Two tabs running chat for the same account each advance the keys on
// their own, so one tab's messages get rejected and each overwrites the other's saved keys. The
// lock lets one tab own chat; the others show "Chat is open in another tab" until they take over.
jest.mock("../../components/Utils/mlsEngineShared", () => ({ releaseSharedMlsEngine: jest.fn() }));

import {
	createChatTabLock,
	LOGOUT_WAIT_MS,
	RECLAIM_POLL_MS,
	TAKEOVER_TIMEOUT_MS,
	type ChatOwnership,
} from "../../components/Chat/chatTabLock";

type Callback = (lock: unknown) => unknown;
type Options = { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal };

const abortError = () => Object.assign(new Error("aborted"), { name: "AbortError" });

/** Web Locks for one browser profile: exclusive, FIFO queue, ifAvailable, steal and signal. */
class FakeLocks {
	private held = new Map<string, { reject: (e: unknown) => void }>();
	private queue = new Map<string, { grant: () => void }[]>();

	request(name: string, options: Options, callback: Callback): Promise<unknown> {
		return new Promise((resolve, reject) => {
			const grant = () => {
				const holder = { reject };
				this.held.set(name, holder);
				Promise.resolve(callback({ name })).then(
					(value) => {
						this.releaseIfHeldBy(name, holder);
						resolve(value);
					},
					(error) => {
						this.releaseIfHeldBy(name, holder);
						reject(error);
					},
				);
			};
			if (options.steal) {
				const previous = this.held.get(name);
				this.held.delete(name);
				previous?.reject(abortError());
				grant();
				return;
			}
			const waiting = this.queue.get(name) ?? [];
			if (!this.held.has(name) && waiting.length === 0) {
				grant();
				return;
			}
			if (options.ifAvailable) {
				Promise.resolve(callback(null)).then(resolve, reject);
				return;
			}
			const entry = { grant };
			waiting.push(entry);
			this.queue.set(name, waiting);
			options.signal?.addEventListener("abort", () => {
				const index = waiting.indexOf(entry);
				if (index !== -1) {
					waiting.splice(index, 1);
					reject(abortError());
				}
			});
		});
	}

	async query() {
		return { held: [...this.held.keys()].map((name) => ({ name })) };
	}

	/** A tab that closes or crashes: the browser frees its lock without asking it. */
	dropHolder(name: string) {
		this.held.delete(name);
		this.queue.get(name)?.shift()?.grant();
	}

	private releaseIfHeldBy(name: string, holder: { reject: (e: unknown) => void }) {
		if (this.held.get(name) !== holder) return;
		this.held.delete(name);
		this.queue.get(name)?.shift()?.grant();
	}
}

/** BroadcastChannel for one browser profile; delivery is async, never to the sender. */
class FakeChannels {
	private channels: { name: string; closed: boolean; onmessage: ((e: { data: unknown }) => void) | null }[] = [];

	create = (name: string) => {
		const channel = {
			name,
			closed: false,
			onmessage: null as ((e: { data: unknown }) => void) | null,
			postMessage: (data: unknown) => {
				this.channels
					.filter((other) => other !== channel && !other.closed && other.name === name)
					.forEach((other) => void Promise.resolve().then(() => other.onmessage?.({ data })));
			},
			close: () => {
				channel.closed = true;
			},
		};
		this.channels.push(channel);
		return channel;
	};
}

let locks: FakeLocks;
let channels: FakeChannels;

beforeEach(() => {
	jest.useFakeTimers();
	locks = new FakeLocks();
	channels = new FakeChannels();
});
afterEach(() => jest.useRealTimers());

function openTab(npub = "npubLAWYER", { deaf = false, onRelease = jest.fn(async () => {}) } = {}) {
	const statuses: ChatOwnership[] = [];
	const lock = createChatTabLock({
		npub,
		locks,
		createChannel: deaf ? () => null : channels.create,
		onRelease,
		onStatus: (status) => statuses.push(status),
	});
	return { lock, statuses, onRelease };
}

const settle = () => jest.advanceTimersByTimeAsync(0);

test("the first tab owns chat and a second tab of the same account is elsewhere", async () => {
	const a = openTab();
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();
	expect(a.lock.status()).toBe("owner");
	expect(b.lock.status()).toBe("elsewhere");
});

test("a different account in another tab has its own lock", async () => {
	const lawyer = openTab("npubLAWYER");
	const client = openTab("npubCLIENT");
	await lawyer.lock.ensure();
	await client.lock.ensure();
	expect(lawyer.lock.status()).toBe("owner");
	expect(client.lock.status()).toBe("owner");
});

test("taking over: the old tab finishes releasing before the new tab owns chat", async () => {
	let finishRelease: () => void = () => {};
	const a = openTab("npubLAWYER", { onRelease: jest.fn(() => new Promise<void>((r) => (finishRelease = r))) });
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();

	const takeOver = b.lock.takeOver();
	await settle();
	expect(a.onRelease).toHaveBeenCalledWith("handover");
	expect(a.lock.status()).toBe("elsewhere");
	expect(b.lock.status()).toBe("taking-over");

	finishRelease();
	await takeOver;
	expect(b.lock.status()).toBe("owner");
});

test(`a tab that doesn't answer is taken over by force after ${TAKEOVER_TIMEOUT_MS / 1000} s, and it learns it lost`, async () => {
	const a = openTab("npubLAWYER", { deaf: true });
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();

	const takeOver = b.lock.takeOver();
	await jest.advanceTimersByTimeAsync(TAKEOVER_TIMEOUT_MS - 1);
	expect(b.lock.status()).toBe("taking-over");
	await jest.advanceTimersByTimeAsync(1);
	await takeOver;
	expect(b.lock.status()).toBe("owner");
	expect(a.lock.status()).toBe("elsewhere");
	expect(a.onRelease).toHaveBeenCalledWith("lost");
});

test("when the owner tab closes, another tab claims chat", async () => {
	const a = openTab();
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();

	a.lock.stop();
	await settle();
	expect(b.lock.status()).toBe("owner");
});

test(`when the owner tab crashes, another tab claims chat within ${RECLAIM_POLL_MS / 1000} s`, async () => {
	const a = openTab("npubLAWYER", { deaf: true });
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();

	locks.dropHolder("moreinlaw-chat:npubLAWYER");
	await jest.advanceTimersByTimeAsync(RECLAIM_POLL_MS);
	expect(b.lock.status()).toBe("owner");
});

test("a tab doesn't take chat back on its own while another tab owns it", async () => {
	const a = openTab();
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();
	await jest.advanceTimersByTimeAsync(RECLAIM_POLL_MS * 3);
	expect(a.lock.status()).toBe("owner");
	expect(b.lock.status()).toBe("elsewhere");
});

test("logging out in another tab makes the owner release first, and nobody claims chat afterwards", async () => {
	const a = openTab();
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();

	await b.lock.prepareForLogout();
	expect(a.onRelease).toHaveBeenCalledWith("handover");
	expect(a.lock.status()).toBe("elsewhere");

	await jest.advanceTimersByTimeAsync(RECLAIM_POLL_MS * 2);
	expect(a.lock.status()).toBe("elsewhere");
});

test("logging out in the owner tab releases its keys before the logout continues", async () => {
	const a = openTab();
	await a.lock.ensure();
	await a.lock.prepareForLogout();
	expect(a.onRelease).toHaveBeenCalledWith("handover");
	expect(a.lock.status()).toBe("off");
});

test(`logging out never waits more than ${LOGOUT_WAIT_MS / 1000} s for an owner that doesn't answer`, async () => {
	const a = openTab("npubLAWYER", { deaf: true });
	const b = openTab();
	await a.lock.ensure();
	await b.lock.ensure();

	const logout = b.lock.prepareForLogout();
	await jest.advanceTimersByTimeAsync(LOGOUT_WAIT_MS);
	await expect(logout).resolves.toBeUndefined();
});

test("a browser without Web Locks simply owns chat, as before", () => {
	const statuses: ChatOwnership[] = [];
	const lock = createChatTabLock({
		npub: "npubLAWYER",
		locks: null,
		createChannel: channels.create,
		onRelease: jest.fn(async () => {}),
		onStatus: (status) => statuses.push(status),
	});
	void lock.ensure();
	expect(lock.status()).toBe("owner");
});
