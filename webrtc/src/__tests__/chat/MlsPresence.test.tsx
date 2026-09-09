import { render } from "@testing-library/react";
import MlsPresence from "../../components/Chat/MlsPresence";
import { useTokenState } from "../../components/States/AuthStates";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { getSharedMlsSession, ensureOwnKeyPackagePublished } from "../../components/Utils/mlsEngineShared";
import { getSharedInbox } from "../../components/Utils/mlsInboxShared";
import { resolveMlsRelays } from "../../components/Utils/mlsTransport";
import { showAlert } from "../../components/Utils/AlertContext";
import { triggerUnreadRefresh } from "../../hooks/useUnreadMessages";

let mockChatTransport: "websocket" | "nostr" | "mls" = "mls";
jest.mock("../../config/api", () => ({
	get CHAT_TRANSPORT() {
		return mockChatTransport;
	},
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
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	fetchDmRelays: jest.fn(async () => []),
	DEFAULT_RELAYS: ["wss://relay.test"],
}));

jest.mock("../../components/Utils/AlertContext", () => ({
	showAlert: jest.fn(),
}));

jest.mock("../../hooks/useUnreadMessages", () => ({
	triggerUnreadRefresh: jest.fn(),
}));

jest.mock("nostr-tools", () => ({
	nip19: {
		decode: jest.fn(() => ({ type: "nsec", data: new Uint8Array(32) })),
	},
}));

const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

let registerWelcomeListener: jest.Mock;
let welcomeHandlers: { onGroupJoined?: () => void } | undefined;

describe("MlsPresence", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockChatTransport = "mls";
		welcomeHandlers = undefined;

		// Re-set explicitly: jest.clearAllMocks() resets calls but NOT an
		// implementation set without "Once", so a test that makes this reject
		// would otherwise leak that into every test after it.
		(resolveMlsRelays as jest.Mock).mockResolvedValue(["wss://relay.test"]);

		useTokenState.setState({ accessToken: "test-token", authContext: "lawyer" });
		(getNamespacedAccountInfo as jest.Mock).mockReturnValue({ signerType: "nsec", nsec: "nsec1xxx" });

		const session = { publicKeyHex: jest.fn(async () => "ownhex") };
		(getSharedMlsSession as jest.Mock).mockResolvedValue(session);

		registerWelcomeListener = jest.fn((handlers) => {
			welcomeHandlers = handlers;
			return jest.fn();
		});
		(getSharedInbox as jest.Mock).mockReturnValue({ registerWelcomeListener });
	});

	afterEach(() => {
		useTokenState.setState({ accessToken: null, authContext: null });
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

		expect(getSharedMlsSession).toHaveBeenCalledWith("nsec1xxx");
		expect(resolveMlsRelays).toHaveBeenCalledWith(["ownhex"], expect.objectContaining({ defaultRelays: ["wss://relay.test"] }));
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledWith("nsec1xxx", ["wss://relay.test"]);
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

	it("an incoming welcome for an arbitrary peer triggers an unread refresh and a debounced toast", async () => {
		render(<MlsPresence />);
		await flush();

		welcomeHandlers?.onGroupJoined?.();
		expect(triggerUnreadRefresh).toHaveBeenCalledTimes(1);
		expect(showAlert).toHaveBeenCalledWith("New message received", "info");

		// A second welcome landing right after is debounced -- no toast spam.
		welcomeHandlers?.onGroupJoined?.();
		expect(triggerUnreadRefresh).toHaveBeenCalledTimes(2); // badge always refreshes
		expect(showAlert).toHaveBeenCalledTimes(1); // toast doesn't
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
		expect(ensureOwnKeyPackagePublished).toHaveBeenCalledWith("nsec1xxx", ["wss://relay.test"]);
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
});
