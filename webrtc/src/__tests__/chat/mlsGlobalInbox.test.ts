/**
 * mlsGlobalInbox contract tests (AD-65 M7). The wasm engine + relay transport
 * are mocked (real crypto+relay flow is covered by mlsChatSocket's and
 * mlsTransport's own verify scripts/tests); these assert the global inbox
 * correctly gates "is this peer's chat currently open" before recording an
 * incoming message as unread, and that starting it twice for the same
 * session doesn't open a second subscription.
 */
let capturedHandlers: {
	onMessage: (m: { id: string; sender: string; content: string; createdAt: number }) => void;
} | null = null;
const mockInbox = { refresh: jest.fn(async () => {}), close: jest.fn() };
const openInboxMock = jest.fn((...args: unknown[]) => {
	capturedHandlers = args[4] as typeof capturedHandlers;
	return mockInbox;
});
jest.mock("../../components/Utils/mlsTransport", () => ({
	openInbox: (...args: unknown[]) => openInboxMock(...args),
}));

const recordIncomingMessageMock = jest.fn(async function (...args: unknown[]) {
	void args;
});
jest.mock("../../components/Utils/mlsConversationIndex", () => ({
	recordIncomingMessage: (...args: unknown[]) => recordIncomingMessageMock(...args),
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	fetchDmRelays: jest.fn(async () => ["wss://relay.one"]),
	DEFAULT_RELAYS: ["wss://default"],
}));

jest.mock("nostr-tools", () => ({
	nip19: {
		decode: jest.fn(() => ({ type: "nsec", data: new Uint8Array(32) })),
		npubEncode: jest.fn((hex: string) => `npub-${hex}`),
	},
}));

const fakeSession = {
	publicKeyHex: jest.fn(async () => "ownhex"),
	getGroups: jest.fn(async () => []),
};
jest.mock("../../components/Utils/mlsEngineShared", () => ({
	getSharedMlsSession: jest.fn(async () => fakeSession),
}));

import {
	startGlobalMlsInbox,
	stopGlobalMlsInbox,
	markPeerActive,
	markPeerInactive,
} from "../../components/Utils/mlsGlobalInbox";

const flush = async () => {
	for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
	stopGlobalMlsInbox(); // clean up any prior test's running inbox first
	jest.clearAllMocks();
	capturedHandlers = null;
});

test("starts one inbox subscription and records an incoming message as unread", async () => {
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await flush();

	expect(openInboxMock).toHaveBeenCalledTimes(1);
	expect(capturedHandlers).not.toBeNull();

	capturedHandlers!.onMessage({ id: "e1", sender: "peerhex", content: "hi", createdAt: 123 });
	await flush();

	expect(recordIncomingMessageMock).toHaveBeenCalledWith("npubOwn", "peerhex", "npub-peerhex", "hi", 123);
});

test("does not record my own echoed message", async () => {
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await flush();

	capturedHandlers!.onMessage({ id: "e1", sender: "ownhex", content: "hi", createdAt: 123 });
	await flush();

	expect(recordIncomingMessageMock).not.toHaveBeenCalled();
});

test("does not record a message from the currently-active peer, but does once inactive", async () => {
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await flush();

	markPeerActive("peerhex");
	capturedHandlers!.onMessage({ id: "e1", sender: "peerhex", content: "hi", createdAt: 123 });
	await flush();
	expect(recordIncomingMessageMock).not.toHaveBeenCalled();

	markPeerInactive("peerhex");
	capturedHandlers!.onMessage({ id: "e2", sender: "peerhex", content: "hi again", createdAt: 124 });
	await flush();
	expect(recordIncomingMessageMock).toHaveBeenCalledWith("npubOwn", "peerhex", "npub-peerhex", "hi again", 124);
});

test("starting twice for the same session is idempotent (no second subscription)", async () => {
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await flush();

	expect(openInboxMock).toHaveBeenCalledTimes(1);
});

test("starting for a different session closes the previous inbox and opens a new one", async () => {
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await flush();
	await startGlobalMlsInbox("nsec1yyy", "npubOther");
	await flush();

	expect(mockInbox.close).toHaveBeenCalledTimes(1);
	expect(openInboxMock).toHaveBeenCalledTimes(2);
});

test("stopGlobalMlsInbox closes the inbox", async () => {
	await startGlobalMlsInbox("nsec1xxx", "npubOwn");
	await flush();

	stopGlobalMlsInbox();

	expect(mockInbox.close).toHaveBeenCalledTimes(1);
});
