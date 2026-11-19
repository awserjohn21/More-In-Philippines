import { act, render, renderHook } from "@testing-library/react";
import MlsPresence from "../../components/Chat/MlsPresence";
import { useTokenState } from "../../components/States/AuthStates";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { getSharedMlsSession, ensureOwnKeyPackagePublished } from "../../components/Utils/mlsEngineShared";
import { getSharedInbox } from "../../components/Utils/mlsInboxShared";
import { resolveMlsRelays, sendGroupMessage } from "../../components/Utils/mlsTransport";
import { showAlert } from "../../components/Utils/AlertContext";
import { notifyConversationListChanged, triggerUnreadRefresh } from "../../hooks/useUnreadMessages";
import { markChatOpen } from "../../components/Chat/openChats";
import { useNewMessageAnnouncements } from "../../components/Chat/newMessageNotice";
import { getCachedPeerActivity, putCachedMessages } from "../../components/Utils/chatCache";
import { adoptConversation, resetConversationAdoption } from "../../components/Chat/conversationAdoption";
import { isRetiredRoomGroup } from "../../components/Utils/mlsChatSocket";
import type { UnroutedMessageHandler } from "../../components/Utils/mlsInboxShared";
import { createDmCatchUp } from "../../components/Chat/dmCatchUp";
import api from "../../components/Utils/apiClient";
import { getCachedPeerInvite, putCachedPeerInvite, putLeftOut } from "../../components/Utils/mlsStateCache";
import { useChatOwnership } from "../../components/Chat/chatOwnership";
import { ensureChatOwnership } from "../../components/Chat/chatTabLock";
import { resetChatSigner, resumeChatSigner } from "../../components/Utils/chatSignerAccount";
import type { ChatSigner } from "../../components/Utils/chatSigner";

let mockChatTransport: "websocket" | "nostr" | "mls" = "mls";
let mockOfflineDelivery = false;
jest.mock("../../config/api", () => ({
	get CHAT_TRANSPORT() {
		return mockChatTransport;
	},
	get CHAT_OFFLINE_DELIVERY() {
		return mockOfflineDelivery;
	},
	CHAT_EXTENSION_SIGNER: true,
	CHAT_MULTI_DEVICE: true,
}));

const mockEnqueue = jest.fn();
const mockStopCatchUp = jest.fn();
let mockCatchUpDeps: { onMessage: (peerNpub: string, message: Record<string, unknown>) => void } | undefined;
jest.mock("../../components/Chat/chatTabLock", () => ({ ensureChatOwnership: jest.fn(async () => "owner") }));
jest.mock("../../components/Chat/dmCatchUp", () => ({
	createDmCatchUp: jest.fn((deps) => {
		mockCatchUpDeps = deps;
		return { enqueue: mockEnqueue, stop: mockStopCatchUp };
	}),
}));
jest.mock("../../components/Utils/apiClient", () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock("../../components/Utils/mlsStateCache", () => ({
	getCachedPeerInvite: jest.fn(async () => null),
	putCachedPeerInvite: jest.fn(async () => {}),
	putLeftOut: jest.fn(async () => null),
}));

jest.mock("../../components/Utils/mlsEngine", () => ({
	isMlsSupported: jest.fn(() => true),
}));

jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(),
}));

jest.mock("../../components/Utils/mlsEngineShared", () => ({
	getSharedMlsSession: jest.fn(),
	ensureOwnKeyPackagePublished: jest.fn(async () => true),
	KEY_PACKAGE_REFRESH_MS: 90_000,
}));

jest.mock("../../components/Utils/mlsInboxShared", () => ({
	getSharedInbox: jest.fn(),
}));

jest.mock("../../components/Utils/mlsTransport", () => ({
	resolveMlsRelays: jest.fn(async () => ["wss://relay.test"]),
	sendGroupMessage: jest.fn(async () => true),
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	fetchDmRelays: jest.fn(async () => []),
	DEFAULT_RELAYS: ["wss://relay.test"],
	convertToHex: (npub: string) => npub.replace("npub-", ""),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
	showAlert: jest.fn(),
}));

jest.mock("../../hooks/useUnreadMessages", () => ({
	triggerUnreadRefresh: jest.fn(),
	notifyConversationListChanged: jest.fn(),
}));

jest.mock("nostr-tools", () => ({
	nip19: {
		decode: jest.fn(() => ({ type: "nsec", data: new Uint8Array(32) })),
		npubEncode: jest.fn((hex: string) => `npub-${hex}`),
	},
	getPublicKey: jest.fn(() => "ownhex"),
}));

jest.mock("../../components/Utils/chatCache", () => ({
	putCachedMessages: jest.fn(async () => {}),
	getCachedPeerActivity: jest.fn(async () => new Map()),
}));

jest.mock("../../components/Chat/conversationAdoption", () => ({
	adoptConversation: jest.fn(async () => "listed"),
	resetConversationAdoption: jest.fn(),
}));

// The real module pulls in the whole socket; presence only asks it one question.
jest.mock("../../components/Utils/mlsChatSocket", () => ({
	isRetiredRoomGroup: jest.fn(() => false),
}));

jest.mock("../../components/Utils/mlsChatMessage", () => ({
	mlsToChatMessage: jest.fn((m: { id: string; sender: string; content: string }) => ({
		id: m.id,
		conversation_id: -1,
		sender_user_id: m.sender,
		body: m.content,
		created_at: "2026-10-01T00:00:00.000Z",
	})),
}));

const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

let registerWelcomeListener: jest.Mock;
const retryRefusedMock = jest.fn();
let welcomeHandlers:
	| {
			onGroupJoined?: (info: { mlsGroupId: string; welcomeCreatedAt?: number }) => void;
			onInvitationForOtherDevice?: (info: { from: string; createdAt?: number }) => void;
	  }
	| undefined;
let unroutedHandler: UnroutedMessageHandler | undefined;
let session: { createMessage: jest.Mock } & Record<string, unknown>;
let sessionMessages: Record<string, { id: string; sender: string; content: string; tags?: string[][]; createdAt: number }[]>;

const nowSecs = () => Math.floor(Date.now() / 1000);
const fromPeer = (id: string, content = "hello", createdAt = nowSecs(), tags: string[][] = []) => ({
	id,
	sender: "peer",
	content,
	tags,
	createdAt,
});

describe("MlsPresence", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockChatTransport = "mls";
		welcomeHandlers = undefined;
		unroutedHandler = undefined;
		sessionMessages = {};
		(isRetiredRoomGroup as jest.Mock).mockReturnValue(false);
		(ensureOwnKeyPackagePublished as jest.Mock).mockResolvedValue(true);
		(adoptConversation as jest.Mock).mockResolvedValue("listed");
		(getCachedPeerActivity as jest.Mock).mockResolvedValue(new Map());
		(api.get as jest.Mock).mockResolvedValue({ data: { conversations: [] } });

		// Re-set explicitly: jest.clearAllMocks() resets calls but NOT an
		// implementation set without "Once", so a test that makes this reject
		// would otherwise leak that into every test after it.
		(resolveMlsRelays as jest.Mock).mockResolvedValue(["wss://relay.test"]);

		useTokenState.setState({ accessToken: "test-token", authContext: "lawyer" });
		(getNamespacedAccountInfo as jest.Mock).mockReturnValue({ signerType: "nsec", nsec: "nsec1xxx" });

		session = {
			createMessage: jest.fn(async () => '{"id":"ack-event"}'),
			publicKeyHex: jest.fn(async () => "ownhex"),
			getGroups: jest.fn(async () => [
				{ mlsGroupId: "dm-1", nostrGroupId: "ng-dm", name: "Direct message", memberPubkeys: ["ownhex", "peer"] },
				{ mlsGroupId: "room-1", nostrGroupId: "ng-room", name: "Room chat", memberPubkeys: ["ownhex", "peer"] },
				{ mlsGroupId: "legacy-room", nostrGroupId: "ng-lr", name: "Direct message", memberPubkeys: ["ownhex", "peer"] },
			]),
			getMessages: jest.fn(async (id: string) => sessionMessages[id] ?? []),
		};
		(getSharedMlsSession as jest.Mock).mockResolvedValue(session);

		registerWelcomeListener = jest.fn((handlers) => {
			welcomeHandlers = handlers;
			return jest.fn();
		});
		(getSharedInbox as jest.Mock).mockReturnValue({
			registerWelcomeListener,
			registerUnroutedListener: jest.fn((handler: UnroutedMessageHandler) => {
				unroutedHandler = handler;
				return jest.fn();
			}),
			retryRefused: retryRefusedMock,
		});
	});

	afterEach(() => {
		useTokenState.setState({ accessToken: null, authContext: null, npub: null });
	});

	it("does nothing without an access token", async () => {
		useTokenState.setState({ accessToken: null });
		render(<MlsPresence />);
		await flush();

		expect(getSharedMlsSession).not.toHaveBeenCalled();
	});

	it("does nothing for super_admin/paralegal authContext", async () => {
		useTokenState.setState({ authContext: "super_admin" });
		render(<MlsPresence />);
		await flush();

		expect(getSharedMlsSession).not.toHaveBeenCalled();
		expect(getSharedInbox).not.toHaveBeenCalled();
	});

	it("does nothing when CHAT_TRANSPORT isn't mls", async () => {
		mockChatTransport = "websocket";
		render(<MlsPresence />);
		await flush();

		expect(getSharedMlsSession).not.toHaveBeenCalled();
	});

	it("publishes a key package and opens the shared inbox for client/lawyer roles", async () => {
		render(<MlsPresence />);
		await flush();

		expect(getSharedMlsSession).toHaveBeenCalledWith(expect.objectContaining({ kind: "nsec", pubkeyHex: "ownhex" }));
		expect(resolveMlsRelays).toHaveBeenCalledWith(["ownhex"], expect.objectContaining({ defaultRelays: ["wss://relay.test"] }));
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledWith(
			expect.objectContaining({ kind: "nsec", pubkeyHex: "ownhex" }),
			["wss://relay.test"],
		);
		expect(getSharedInbox).toHaveBeenCalled();
	});

	it("heartbeat republishes the key package every KEY_PACKAGE_REFRESH_MS, independent of any MlsChatSocket", async () => {
		jest.useFakeTimers();
		render(<MlsPresence />);
		await jest.advanceTimersByTimeAsync(0);
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledTimes(1);

		await jest.advanceTimersByTimeAsync(90_000);
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledTimes(2);

		await jest.advanceTimersByTimeAsync(90_000);
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledTimes(3);

		jest.useRealTimers();
	});

	it("a welcome refreshes the badge but doesn't toast -- relays replay recent welcomes on every open", async () => {
		render(<MlsPresence />);
		await flush();

		welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "dm-1" });
		await flush();
		expect(triggerUnreadRefresh).toHaveBeenCalledTimes(1);
		// A new conversation must show up in the Messages list straight away, not on its poll.
		expect(notifyConversationListChanged).toHaveBeenCalledTimes(1);
		expect(showAlert).not.toHaveBeenCalled();
	});

	it("a video-room chat line's welcome refreshes nothing", async () => {
		render(<MlsPresence />);
		await flush();

		welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "room-1" });
		await flush();
		expect(triggerUnreadRefresh).not.toHaveBeenCalled();
		expect(notifyConversationListChanged).not.toHaveBeenCalled();
		expect(showAlert).not.toHaveBeenCalled();
	});

	it("a welcome for a group it can't find still refreshes the badge", async () => {
		render(<MlsPresence />);
		await flush();

		welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "unknown-group" });
		await flush();
		expect(triggerUnreadRefresh).toHaveBeenCalledTimes(1);
	});

	// --- messages for a thread nobody has open --------------------------------------

	it("records a background 1:1 message for the badge and list, and toasts once", async () => {
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("m1"), "dm-1");
		await flush();
		expect(putCachedMessages).toHaveBeenCalledWith(
			"npub-ownhex",
			"npub-peer",
			[expect.objectContaining({ id: "m1", body: "hello" })],
		);
		expect(triggerUnreadRefresh).toHaveBeenCalled();
		// The list must update with the pop-up, not up to 15s later.
		expect(notifyConversationListChanged).toHaveBeenCalledTimes(1);
		expect(showAlert).toHaveBeenCalledWith("New message received", "info");

		unroutedHandler?.(fromPeer("m2"), "dm-1");
		await flush();
		expect(putCachedMessages).toHaveBeenCalledTimes(2);
		expect(showAlert).toHaveBeenCalledTimes(1); // debounced
	});

	it("hands a background message to the new-message card when one is on screen, instead of the plain alert", async () => {
		const onAnnouncement = jest.fn();
		const card = renderHook(() => useNewMessageAnnouncements(onAnnouncement));
		try {
			render(<MlsPresence />);
			await flush();

			unroutedHandler?.(fromPeer("m1"), "dm-1");
			await flush();
			expect(onAnnouncement).toHaveBeenCalledWith({ peerHex: "peer", peerNpub: "npub-peer" });
			expect(showAlert).not.toHaveBeenCalled();
		} finally {
			card.unmount();
		}
	});

	it("no pop-up for a message from the person whose chat is on screen; it's still recorded", async () => {
		const unmark = markChatOpen("peer");
		try {
			render(<MlsPresence />);
			await flush();

			unroutedHandler?.(fromPeer("m1"), "dm-1");
			await flush();
			expect(putCachedMessages).toHaveBeenCalledTimes(1);
			expect(notifyConversationListChanged).toHaveBeenCalledTimes(1);
			expect(showAlert).not.toHaveBeenCalled();
		} finally {
			unmark();
		}
	});

	it("history replayed from before presence started is recorded, but doesn't toast", async () => {
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("old", "from last week", nowSecs() - 7 * 24 * 3600), "dm-1");
		await flush();
		expect(putCachedMessages).toHaveBeenCalledTimes(1);
		expect(showAlert).not.toHaveBeenCalled();
	});

	it.each([
		["our own echo", { ...fromPeer("own"), sender: "ownhex" }, "dm-1"],
		["a delivery receipt", fromPeer("ack", "", nowSecs(), [["ack-of", "x"]]), "dm-1"],
		["a room challenge", fromPeer("hello", "", nowSecs(), [["room-hello", "n"]]), "dm-1"],
		["a blank message", fromPeer("blank", "   "), "dm-1"],
		["a video-room group's message", fromPeer("r"), "room-1"],
		["a group it doesn't know", fromPeer("u"), "unknown-group"],
	])("ignores %s", async (_label, msg, group) => {
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(msg, group);
		await flush();
		expect(putCachedMessages).not.toHaveBeenCalled();
		expect(showAlert).not.toHaveBeenCalled();
		expect(session.createMessage).not.toHaveBeenCalled();
	});

	// --- a chat started elsewhere (e.g. the phone app) ----------------------------------

	it("lists a background message from someone with no conversation yet, before announcing it", async () => {
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("m1"), "dm-1");
		await flush();
		expect(adoptConversation).toHaveBeenCalledWith("npub-ownhex", "npub-peer");
		const listed = (adoptConversation as jest.Mock).mock.invocationCallOrder[0];
		const announced = (notifyConversationListChanged as jest.Mock).mock.invocationCallOrder[0];
		expect(listed).toBeLessThan(announced);
	});

	it("drops a message the server refuses: not recorded, not announced, no receipt", async () => {
		(adoptConversation as jest.Mock).mockResolvedValue("refused");
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("m1"), "dm-1");
		await flush();
		expect(putCachedMessages).not.toHaveBeenCalled();
		expect(notifyConversationListChanged).not.toHaveBeenCalled();
		expect(showAlert).not.toHaveBeenCalled();
		expect(session.createMessage).not.toHaveBeenCalled();
	});

	it("a failed listing still records and announces the message", async () => {
		(adoptConversation as jest.Mock).mockResolvedValue("failed");
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("m1"), "dm-1");
		await flush();
		expect(putCachedMessages).toHaveBeenCalledTimes(1);
		expect(showAlert).toHaveBeenCalledWith("New message received", "info");
		expect(session.createMessage).toHaveBeenCalledWith("dm-1", "", JSON.stringify([["ack-of", "m1"]]), undefined);
	});

	it("on start, lists people who messaged earlier but have no conversation", async () => {
		(api.get as jest.Mock).mockResolvedValue({ data: { conversations: [{ peer_npub: "npub-peer" }] } });
		(getCachedPeerActivity as jest.Mock).mockResolvedValue(
			new Map([
				["npub-peer", {}],
				["npub-phone", {}],
			]),
		);
		render(<MlsPresence />);
		await flush();

		expect(adoptConversation).toHaveBeenCalledTimes(1);
		expect(adoptConversation).toHaveBeenCalledWith("npub-ownhex", "npub-phone");
		expect(notifyConversationListChanged).toHaveBeenCalledTimes(1);
	});

	it("on start, a refused earlier sender doesn't refresh the list", async () => {
		(adoptConversation as jest.Mock).mockResolvedValue("refused");
		(getCachedPeerActivity as jest.Mock).mockResolvedValue(new Map([["npub-phone", {}]]));
		render(<MlsPresence />);
		await flush();

		expect(adoptConversation).toHaveBeenCalledWith("npub-ownhex", "npub-phone");
		expect(notifyConversationListChanged).not.toHaveBeenCalled();
	});

	it("forgets who was refused when the account signs out", async () => {
		const { unmount } = render(<MlsPresence />);
		await flush();
		unmount();
		expect(resetConversationAdoption).toHaveBeenCalled();
	});

	// --- receipts: the sender sees Delivered once this app has the message -------------

	it("sends a receipt for a background message, so the sender sees Delivered", async () => {
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("m1"), "dm-1");
		await flush();
		expect(session.createMessage).toHaveBeenCalledWith("dm-1", "", JSON.stringify([["ack-of", "m1"]]), undefined);
		expect(sendGroupMessage).toHaveBeenCalledWith('{"id":"ack-event"}', ["wss://relay.test"]);
	});

	it("a receipt that fails still leaves the message recorded and announced", async () => {
		session.createMessage.mockRejectedValueOnce(new Error("relay down"));
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("m1"), "dm-1");
		await flush();
		expect(putCachedMessages).toHaveBeenCalledTimes(1);
		expect(notifyConversationListChanged).toHaveBeenCalledTimes(1);
		expect(showAlert).toHaveBeenCalledWith("New message received", "info");
	});

	it("ignores a retired room line's group", async () => {
		(isRetiredRoomGroup as jest.Mock).mockReturnValue(true);
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("late"), "dm-1");
		await flush();
		expect(putCachedMessages).not.toHaveBeenCalled();
	});

	it("ignores a pre-kind room group, recognised from the peer's challenges and lack of receipts", async () => {
		sessionMessages["legacy-room"] = [fromPeer("h", "", nowSecs() - 60, [["room-hello", "n"]])];
		render(<MlsPresence />);
		await flush();

		unroutedHandler?.(fromPeer("room-text", "hi everyone"), "legacy-room");
		await flush();
		expect(putCachedMessages).not.toHaveBeenCalled();
	});

	// --- restarts and key-package retries ---------------------------------------------

	it("a token refresh doesn't restart presence; an account switch does", async () => {
		useTokenState.setState({ npub: "npub-a" });
		render(<MlsPresence />);
		await flush();
		expect(getSharedInbox).toHaveBeenCalledTimes(1);

		useTokenState.setState({ accessToken: "refreshed-token" });
		await flush();
		expect(getSharedInbox).toHaveBeenCalledTimes(1);

		useTokenState.setState({ npub: "npub-b" });
		await flush();
		expect(getSharedInbox).toHaveBeenCalledTimes(2);
	});

	it("keeps the inbox open but retries a rejected key package, warning after three", async () => {
		jest.useFakeTimers();
		(ensureOwnKeyPackagePublished as jest.Mock).mockResolvedValue(false);
		render(<MlsPresence />);
		await jest.advanceTimersByTimeAsync(0);
		// Existing conversations must not go deaf just because publishing failed.
		expect(getSharedInbox).toHaveBeenCalled();
		expect(showAlert).not.toHaveBeenCalled();

		await jest.advanceTimersByTimeAsync(5_000);
		await jest.advanceTimersByTimeAsync(5_000);
		expect(showAlert).toHaveBeenCalledWith(expect.stringContaining("can't reach its relays"), "warning");
		const callsBeforeSuccess = (ensureOwnKeyPackagePublished as jest.Mock).mock.calls.length;

		(ensureOwnKeyPackagePublished as jest.Mock).mockResolvedValue(true);
		await jest.advanceTimersByTimeAsync(5_000);
		await jest.advanceTimersByTimeAsync(20_000);
		// One more attempt landed and the retrying stopped (only the 90s heartbeat remains).
		expect((ensureOwnKeyPackagePublished as jest.Mock).mock.calls.length).toBe(callsBeforeSuccess + 1);
		expect(showAlert).toHaveBeenCalledTimes(1);
		jest.useRealTimers();
	});

	it("retries instead of dying when relay resolution throws", async () => {
		jest.useFakeTimers();
		// Relay discovery throws outright when it can't reach its relay -- this
		// used to escape as an unhandled rejection, leaving the session with no
		// key-package heartbeat and no background inbox for its whole lifetime.
		(resolveMlsRelays as jest.Mock)
			.mockRejectedValueOnce(new Error("connection failed"))
			.mockResolvedValue(["wss://relay.test"]);

		render(<MlsPresence />);
		await jest.advanceTimersByTimeAsync(0);
		expect(ensureOwnKeyPackagePublished).not.toHaveBeenCalled();
		expect(getSharedInbox).not.toHaveBeenCalled();

		await jest.advanceTimersByTimeAsync(5_000);
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledWith(
			expect.objectContaining({ kind: "nsec", pubkeyHex: "ownhex" }),
			["wss://relay.test"],
		);
		expect(getSharedInbox).toHaveBeenCalled();

		jest.useRealTimers();
	});

	it("stops retrying once unmounted mid-failure", async () => {
		jest.useFakeTimers();
		(resolveMlsRelays as jest.Mock).mockRejectedValue(new Error("connection failed"));

		const { unmount } = render(<MlsPresence />);
		await jest.advanceTimersByTimeAsync(0);
		unmount();

		await jest.advanceTimersByTimeAsync(30_000);
		expect(ensureOwnKeyPackagePublished).not.toHaveBeenCalled();

		jest.useRealTimers();
	});

	it("cleans up its heartbeat and welcome listener on logout", async () => {
		jest.useFakeTimers();
		const unregister = jest.fn();
		registerWelcomeListener.mockImplementation((handlers) => {
			welcomeHandlers = handlers;
			return unregister;
		});

		const { unmount } = render(<MlsPresence />);
		await jest.advanceTimersByTimeAsync(0);
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledTimes(1);

		unmount();
		expect(unregister).toHaveBeenCalled();

		await jest.advanceTimersByTimeAsync(90_000);
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledTimes(1); // no further heartbeat ticks

		jest.useRealTimers();
	});

	// Offline delivery: conversations that need fixing are caught up in the background, so a
	// message reaches someone who logged out without either person opening that chat.
	describe("background catch-up", () => {
		beforeEach(() => {
			mockOfflineDelivery = true;
			(api.get as jest.Mock).mockResolvedValue({
				data: { conversations: [{ peer_npub: "npub-peer" }, { peer_npub: "npub-newperson" }] },
			});
			(getCachedPeerInvite as jest.Mock).mockResolvedValue(null);
		});
		afterEach(() => {
			mockOfflineDelivery = false;
		});

		it("after login, catches up only the conversations with no room on this device", async () => {
			render(<MlsPresence />);
			await flush();
			expect(mockEnqueue).toHaveBeenCalledWith("npub-newperson");
			expect(mockEnqueue).not.toHaveBeenCalledWith("npub-peer");
		});

		it("a 1:1 invitation is remembered and its conversation caught up", async () => {
			render(<MlsPresence />);
			await flush();
			mockEnqueue.mockClear();
			welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "dm-1", welcomeCreatedAt: 500 });
			await flush();
			expect(putCachedPeerInvite).toHaveBeenCalledWith("npub-ownhex", "peer", { groupId: "dm-1", at: 500 });
			// Urgent: this side's re-send of stuck messages is what the other person is waiting on.
			expect(mockEnqueue).toHaveBeenCalledWith("npub-peer", { urgent: true });
		});

		it("an invitation no newer than the remembered one changes nothing", async () => {
			(getCachedPeerInvite as jest.Mock).mockResolvedValue({ groupId: "dm-1", at: 900 });
			render(<MlsPresence />);
			await flush();
			mockEnqueue.mockClear();
			welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "dm-1", welcomeCreatedAt: 500 });
			await flush();
			expect(putCachedPeerInvite).not.toHaveBeenCalled();
			expect(mockEnqueue).not.toHaveBeenCalled();
		});

		it("an invitation into a room without this device is remembered and its conversation caught up", async () => {
			(putLeftOut as jest.Mock).mockResolvedValue({ at: 500, answered: false });
			render(<MlsPresence />);
			await flush();
			mockEnqueue.mockClear();
			welcomeHandlers?.onInvitationForOtherDevice?.({ from: "peer", createdAt: 500 });
			await flush();
			expect(putLeftOut).toHaveBeenCalledWith("npub-ownhex", "peer", 500);
			expect(mockEnqueue).toHaveBeenCalledWith("npub-peer", { urgent: true });
		});

		it("one already answered with a room that includes this device is not caught up again", async () => {
			(putLeftOut as jest.Mock).mockResolvedValue({ at: 500, answered: true });
			render(<MlsPresence />);
			await flush();
			mockEnqueue.mockClear();
			welcomeHandlers?.onInvitationForOtherDevice?.({ from: "peer", createdAt: 500 });
			await flush();
			expect(mockEnqueue).not.toHaveBeenCalled();
		});

		it("a video-room invitation doesn't start a catch-up", async () => {
			render(<MlsPresence />);
			await flush();
			mockEnqueue.mockClear();
			welcomeHandlers?.onGroupJoined?.({ mlsGroupId: "room-1", welcomeCreatedAt: 500 });
			await flush();
			expect(mockEnqueue).not.toHaveBeenCalled();
		});

		it("a message that arrives during catch-up reaches the list and the card", async () => {
			const onAnnouncement = jest.fn();
			const card = renderHook(() => useNewMessageAnnouncements(onAnnouncement));
			try {
				render(<MlsPresence />);
				await flush();
				mockCatchUpDeps?.onMessage("npub-peer", {
					id: "m1",
					conversation_id: -1,
					sender_user_id: "peer",
					body: "sent while you were away",
					created_at: new Date().toISOString(),
				});
				await flush();
				expect(putCachedMessages).toHaveBeenCalledWith("npub-ownhex", "npub-peer", [expect.objectContaining({ id: "m1" })]);
				expect(notifyConversationListChanged).toHaveBeenCalled();
				expect(onAnnouncement).toHaveBeenCalledWith({ peerHex: "peer", peerNpub: "npub-peer" });
			} finally {
				card.unmount();
			}
		});

		it("drops a refused message found by catch-up too", async () => {
			render(<MlsPresence />);
			await flush();
			(adoptConversation as jest.Mock).mockResolvedValue("refused");
			mockCatchUpDeps?.onMessage("npub-client", {
				id: "m1",
				conversation_id: -1,
				sender_user_id: "client",
				body: "hi from another client",
				created_at: new Date().toISOString(),
			});
			await flush();
			expect(adoptConversation).toHaveBeenCalledWith("npub-ownhex", "npub-client");
			expect(putCachedMessages).not.toHaveBeenCalled();
			expect(notifyConversationListChanged).not.toHaveBeenCalled();
		});

		it("our own messages echoed during catch-up are not recorded as new", async () => {
			render(<MlsPresence />);
			await flush();
			mockCatchUpDeps?.onMessage("npub-peer", {
				id: "mine",
				conversation_id: -1,
				sender_user_id: "ownhex",
				body: "re-sent",
				created_at: new Date().toISOString(),
			});
			await flush();
			expect(putCachedMessages).not.toHaveBeenCalled();
		});

		it("logging out stops the catch-up", async () => {
			const { unmount } = render(<MlsPresence />);
			await flush();
			unmount();
			expect(mockStopCatchUp).toHaveBeenCalled();
		});

		it("with offline delivery off, nothing is caught up", async () => {
			mockOfflineDelivery = false;
			render(<MlsPresence />);
			await flush();
			expect(createDmCatchUp).not.toHaveBeenCalled();
			expect(mockEnqueue).not.toHaveBeenCalled();
		});
	});

	describe("one chat tab per account", () => {
		beforeEach(() => useTokenState.setState({ npub: "npubMe" }));
		afterEach(() => useChatOwnership.setState({ status: "off" }));

		it("starts no background inbox in a tab where chat is open elsewhere, and starts once it owns chat", async () => {
			useChatOwnership.setState({ status: "elsewhere" });
			render(<MlsPresence />);
			await flush();
			expect(ensureChatOwnership).toHaveBeenCalledWith("npubMe", { takeOver: false });
			expect(getSharedMlsSession).not.toHaveBeenCalled();

			act(() => useChatOwnership.setState({ status: "owner" }));
			await flush();
			expect(getSharedMlsSession).toHaveBeenCalled();
			expect(registerWelcomeListener).toHaveBeenCalled();
		});

		it("stops the background inbox when another tab takes chat over", async () => {
			useChatOwnership.setState({ status: "owner" });
			render(<MlsPresence />);
			await flush();
			const unregisterWelcome = registerWelcomeListener.mock.results[0].value as jest.Mock;

			act(() => useChatOwnership.setState({ status: "elsewhere" }));
			await flush();
			expect(unregisterWelcome).toHaveBeenCalled();
		});
	});
	describe("signed in with a NIP-07 extension", () => {
		const EXT_HEX = "e".repeat(64);
		beforeEach(() => {
			resetChatSigner();
			(getNamespacedAccountInfo as jest.Mock).mockReturnValue({ signerType: "nip-07", pubkey: EXT_HEX });
			(window as unknown as { nostr?: unknown }).nostr = {
				getPublicKey: jest.fn(async () => EXT_HEX),
				signEvent: jest.fn().mockRejectedValueOnce(new Error("denied")),
				nip44: { encrypt: jest.fn(), decrypt: jest.fn() },
			};
		});
		afterEach(() => {
			delete (window as unknown as { nostr?: unknown }).nostr;
			resetChatSigner();
		});

		it("keeps presence for an extension login, through the extension signer", async () => {
			render(<MlsPresence />);
			await flush();

			expect(getSharedMlsSession).toHaveBeenCalledWith(expect.objectContaining({ kind: "nip-07", pubkeyHex: EXT_HEX }));
			expect(getSharedInbox).toHaveBeenCalled();
		});

		it("asks once for the extension's permission after a refusal, and resumes on Try again", async () => {
			render(<MlsPresence />);
			await flush();
			const signer = (getSharedMlsSession as jest.Mock).mock.calls[0][0] as ChatSigner;
			const publishesBefore = (ensureOwnKeyPackagePublished as jest.Mock).mock.calls.length;

			await act(async () => {
				await signer.signEvent({ kind: 1, content: "", tags: [], created_at: 1 }).catch(() => {});
			});
			expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/extension/i), "warning");

			await act(async () => resumeChatSigner());
			await flush();
			expect(retryRefusedMock).toHaveBeenCalled();
			expect((ensureOwnKeyPackagePublished as jest.Mock).mock.calls.length).toBeGreaterThan(publishesBefore);
		});
	});
});
