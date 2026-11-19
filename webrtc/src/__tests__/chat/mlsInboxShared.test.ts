/**
 * mlsInboxShared tests — the shared per-user relay inbox that fixes the
 * cross-talk / duplicate-processing bug found while planning the room-chat
 * MLS migration: `mlsTransport.openInbox` has no concept of "which
 * conversation" a message belongs to, so opening several conversations
 * concurrently (exactly what pairwise room-chat fan-out does) previously
 * meant N independent inboxes each re-decrypting every group's messages.
 *
 * `mlsTransport` is mocked here so these tests control exactly what the
 * "real" relay inbox delivers, and assert mlsInboxShared's routing/lifecycle
 * on top of it.
 */
jest.mock("../../components/Utils/mlsTransport", () => ({
	openInbox: jest.fn(),
	OFFLINE_WELCOME_MAX_AGE_S: 7 * 24 * 60 * 60,
}));
let mockOfflineDelivery = true;
jest.mock("../../config/api", () => ({
	...jest.requireActual("../../test/apiConfigMock"),
	get CHAT_OFFLINE_DELIVERY() {
		return mockOfflineDelivery;
	},
}));

import { getSharedInbox, resetSharedInbox } from "../../components/Utils/mlsInboxShared";
import { openInbox } from "../../components/Utils/mlsTransport";
import type { MlsSession, MlsGroupInfo } from "../../components/Utils/mlsEngine";
import type { InboxHandlers } from "../../components/Utils/mlsTransport";
import { SignerRefusedError, type ChatSigner } from "../../components/Utils/chatSigner";

const signerFor = (pubkeyHex: string): ChatSigner => ({
	kind: "nsec",
	pubkeyHex,
	signEvent: jest.fn(),
	wrapGift: jest.fn(),
	unwrapGift: jest.fn(),
});

const makeSession = (groups: MlsGroupInfo[]): MlsSession => ({
	publicKeyHex: jest.fn(async () => "own"),
	createUnsignedKeyPackage: jest.fn(async () => "{}"),
	addMembers: jest.fn(),
	createGroupWithMembers: jest.fn(),
	alreadyProcessed: jest.fn(async () => false),
	mergePendingCommit: jest.fn(),
	createGroup: jest.fn(),
	joinGroup: jest.fn(),
	createMessage: jest.fn(),
	processMessage: jest.fn(),
	getGroups: jest.fn(async () => groups),
	getMessages: jest.fn(async () => []),
	exportSnapshot: jest.fn(async () => ""),
	// Attachment methods exist for interface completeness — the shared inbox routes messages
	// and never encrypts or decrypts a blob itself.
	encryptAttachment: jest.fn(),
	imetaTag: jest.fn(async () => "[]"),
	decryptAttachment: jest.fn(async () => new Uint8Array()),
});

let capturedHandlers: Required<InboxHandlers>;
const fakeRefresh = jest.fn(async () => {});
const fakeClose = jest.fn();
const fakeRetryRefused = jest.fn();

beforeEach(() => {
	// Order matters: resetSharedInbox() tears down the PREVIOUS test's entry
	// (most tests never explicitly unregister), which calls the previous
	// test's mocked `close()` — clearAllMocks() must run after that, not
	// before, or this cleanup call itself contaminates the next test's count.
	resetSharedInbox();
	jest.clearAllMocks();
	mockOfflineDelivery = true;
	(openInbox as jest.Mock).mockImplementation((...args: unknown[]) => {
		capturedHandlers = args[3] as Required<InboxHandlers>;
		return { refresh: fakeRefresh, close: fakeClose, retryRefused: fakeRetryRefused };
	});
});

test("opens the real inbox exactly once for one identity, no matter how many conversations register", () => {
	const session = makeSession([]);
	const a = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const b = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	a.registerGroupListener("g1", {});
	b.registerGroupListener("g2", {});
	expect(openInbox).toHaveBeenCalledTimes(1);
});

test("a different identity gets its own real inbox", () => {
	const session = makeSession([]);
	getSharedInbox(session, signerFor("own-a"), ["wss://r"]);
	getSharedInbox(session, signerFor("own-b"), ["wss://r"]);
	expect(openInbox).toHaveBeenCalledTimes(2);
});

test("routes an incoming message only to the listener for its own group — no cross-talk", async () => {
	const session = makeSession([
		{ mlsGroupId: "mls-a", nostrGroupId: "nostr-a", name: "", memberPubkeys: [] },
		{ mlsGroupId: "mls-b", nostrGroupId: "nostr-b", name: "", memberPubkeys: [] },
	]);
	const shared = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const onMessageA = jest.fn();
	const onMessageB = jest.fn();
	shared.registerGroupListener("mls-a", { onMessage: onMessageA });
	shared.registerGroupListener("mls-b", { onMessage: onMessageB });
	await shared.refresh(); // builds the nostrGroupId -> mlsGroupId map

	const msg = { id: "e1", sender: "peer", content: "hi", tags: [], createdAt: 1 };
	capturedHandlers.onMessage(msg, "nostr-a");

	expect(onMessageA).toHaveBeenCalledWith(msg);
	expect(onMessageB).not.toHaveBeenCalled();
});

test("drops a message for a group with no registered listener instead of throwing", async () => {
	const session = makeSession([{ mlsGroupId: "mls-a", nostrGroupId: "nostr-a", name: "", memberPubkeys: [] }]);
	const shared = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	await shared.refresh();
	expect(() =>
		capturedHandlers.onMessage({ id: "e1", sender: "p", content: "x", tags: [], createdAt: 1 }, "nostr-a"),
	).not.toThrow();
});

test("broadcasts onGroupJoined to every registered welcome listener", () => {
	const session = makeSession([]);
	const shared = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const l1 = jest.fn();
	const l2 = jest.fn();
	shared.registerWelcomeListener({ onGroupJoined: l1 });
	shared.registerWelcomeListener({ onGroupJoined: l2 });
	capturedHandlers.onGroupJoined({ mlsGroupId: "g1" });
	expect(l1).toHaveBeenCalledWith({ mlsGroupId: "g1" });
	expect(l2).toHaveBeenCalledWith({ mlsGroupId: "g1" });
});

test("broadcasts a left-out invitation to every registered welcome listener", () => {
	const session = makeSession([]);
	const shared = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const l1 = jest.fn();
	const l2 = jest.fn();
	shared.registerWelcomeListener({ onInvitationForOtherDevice: l1 });
	shared.registerWelcomeListener({ onInvitationForOtherDevice: l2 });
	capturedHandlers.onInvitationForOtherDevice({ from: "peer", createdAt: 5 });
	expect(l1).toHaveBeenCalledWith({ from: "peer", createdAt: 5 });
	expect(l2).toHaveBeenCalledWith({ from: "peer", createdAt: 5 });
});

test("closes the real inbox only once every listener (group + welcome) has unregistered", () => {
	const session = makeSession([]);
	const shared = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const unregisterGroup = shared.registerGroupListener("g1", {});
	const unregisterWelcome = shared.registerWelcomeListener({});
	unregisterGroup();
	expect(fakeClose).not.toHaveBeenCalled();
	unregisterWelcome();
	expect(fakeClose).toHaveBeenCalledTimes(1);
});

test("unregistering the same listener twice is a no-op (doesn't double-decrement the refcount)", () => {
	const session = makeSession([]);
	const shared = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const unregisterA = shared.registerGroupListener("g1", {});
	const unregisterB = shared.registerWelcomeListener({});
	unregisterA();
	unregisterA(); // double-call must not under-count refCount and close early
	expect(fakeClose).not.toHaveBeenCalled();
	unregisterB();
	expect(fakeClose).toHaveBeenCalledTimes(1);
});

test("unregistering a replaced listener doesn't silence the one that replaced it", () => {
	// One listener per group: if two registrations ever share a group, the first one's
	// unregister used to delete by key -- removing the survivor too.
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	const session = makeSession([]);
	const inbox = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const first = { onMessage: jest.fn() };
	const second = { onMessage: jest.fn() };
	const unregisterFirst = inbox.registerGroupListener("g1", first);
	inbox.registerGroupListener("g1", second);
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("replaced the first"));

	unregisterFirst();
	inbox.registerWelcomeListener({}); // keep the inbox open past the refcount drop
	return (async () => {
		(session.getGroups as jest.Mock).mockResolvedValue([
			{ mlsGroupId: "g1", nostrGroupId: "ng1", name: "", memberPubkeys: [] },
		]);
		capturedHandlers.onMessage({ id: "m", sender: "p", content: "hi", createdAt: 1 }, "ng1");
		for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
		expect(second.onMessage).toHaveBeenCalledTimes(1);
		expect(first.onMessage).not.toHaveBeenCalled();
		warn.mockRestore();
	})();
});

test("a message nobody is listening for goes to the unrouted listener; a listened-for one doesn't", async () => {
	// Before this hook, a 1:1 message for a thread the user didn't have open was decrypted and
	// dropped, so the badge and the conversation list never learned it had arrived.
	const session = makeSession([
		{ mlsGroupId: "open", nostrGroupId: "ng-open", name: "", memberPubkeys: [] },
		{ mlsGroupId: "closed", nostrGroupId: "ng-closed", name: "", memberPubkeys: [] },
	]);
	const inbox = getSharedInbox(session, signerFor("own"), ["wss://r"]);
	const openListener = { onMessage: jest.fn() };
	inbox.registerGroupListener("open", openListener);
	const unrouted = jest.fn();
	inbox.registerUnroutedListener(unrouted);

	const msg = { id: "m", sender: "p", content: "hi", createdAt: 1 };
	capturedHandlers.onMessage(msg, "ng-closed");
	capturedHandlers.onMessage({ ...msg, id: "m2" }, "ng-open");
	for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));

	expect(unrouted).toHaveBeenCalledTimes(1);
	expect(unrouted).toHaveBeenCalledWith(msg, "closed");
	expect(openListener.onMessage).toHaveBeenCalledTimes(1);
});

// Offline delivery: invitations up to a week old are accepted, so someone away for days can
// still join a room built while they were gone.
test("with offline delivery on, the inbox accepts invitations up to a week old", () => {
	getSharedInbox(makeSession([]), signerFor("own"), ["wss://r"]);
	expect((openInbox as jest.Mock).mock.calls[0][5]).toEqual(expect.objectContaining({ welcomeMaxAgeS: 7 * 24 * 60 * 60 }));
});

test("with offline delivery off, the inbox keeps its default invitation window", () => {
	mockOfflineDelivery = false;
	getSharedInbox(makeSession([]), signerFor("own"), ["wss://r"]);
	expect((openInbox as jest.Mock).mock.calls[0][5]).toEqual(expect.objectContaining({ welcomeMaxAgeS: undefined }));
});

// An extension that refused (or never answered) while opening an invitation: every open chat
// shows the permission notice, and its "Try again" reaches the one real inbox.
test("an extension refusal reaches every welcome listener, and retrying reaches the real inbox", () => {
	const shared = getSharedInbox(makeSession([]), signerFor("own"), ["wss://r"]);
	const first = { onSignerRefused: jest.fn() };
	const second = { onSignerRefused: jest.fn() };
	shared.registerWelcomeListener(first);
	shared.registerWelcomeListener(second);

	const refusal = new SignerRefusedError("timeout");
	capturedHandlers.onSignerRefused(refusal);
	expect(first.onSignerRefused).toHaveBeenCalledWith(refusal);
	expect(second.onSignerRefused).toHaveBeenCalledWith(refusal);

	shared.retryRefused();
	expect(fakeRetryRefused).toHaveBeenCalledTimes(1);
});

// A reload must not open every replayed invitation again (two extension round trips each).
test("the inbox remembers opened invitations in this account's chat store", () => {
	getSharedInbox(makeSession([]), signerFor("ab".repeat(32)), ["wss://r"]);
	const { unwrapCache } = (openInbox as jest.Mock).mock.calls[0][5];
	expect(typeof unwrapCache?.get).toBe("function");
	expect(typeof unwrapCache?.put).toBe("function");
	expect(typeof unwrapCache?.prune).toBe("function");
});
