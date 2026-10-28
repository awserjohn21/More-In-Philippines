/**
 * Chat needs a key-based sign-in (and WebAssembly). When it can't start, both Messages pages
 * say why; the client's used to show nothing at all.
 */
import type { ComponentType } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ClientMessages from "../../components/Client/ClientMessages";
import LawyerMessages from "../../components/Admin/Messages/LawyerMessages";

const PEER_NPUB = "npub1peerxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";

const mockRetry = jest.fn();
const mockDecrypt = jest.fn();
const mockAttachments = { status: null, loading: false, error: null, refresh: jest.fn(), withdrawnCount: 0 };
let mockStatus = "open";

jest.mock("../../components/Utils/apiClient", () => ({
	__esModule: true,
	default: {
		get: jest.fn(async (url: string) =>
			url === "/api/chat/conversations"
				? {
						data: {
							conversations: [
								{
									conversation_id: 7,
									peer_user_id: 2,
									peer_npub: "npub1peerxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
									peer_profile_pic: null,
									last_message_at: null,
									last_message_body: null,
									last_message_sender_user_id: null,
									unread_count: 0,
								},
							],
						},
					}
				: { data: {} },
		),
		post: jest.fn(async () => ({ data: {} })),
	},
	extractApiError: jest.fn(() => "error"),
}));
jest.mock("../../components/Utils/AlertContext", () => ({
	__esModule: true,
	showAlert: jest.fn(),
	showConfirm: jest.fn(async () => true),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	__esModule: true,
	DEFAULT_RELAYS: [],
	convertToHex: (npub: string) => `hex-${npub}`,
	fetchMetadata: jest.fn(async () => null),
	fetchMetadataMany: jest.fn(async () => null),
}));
jest.mock("../../hooks/useChat", () => ({
	__esModule: true,
	// Same contract as the real hook: the list and the callbacks keep their identity until they change.
	useChat: () => ({
		messages: [],
		status: mockStatus,
		error: null,
		sendMessage: jest.fn(),
		retryMessage: mockRetry,
		hasUnsent: false,
		resolvedPeerId: "peerhex",
		prepareAttachment: jest.fn(),
		decryptAttachment: mockDecrypt,
	}),
}));
jest.mock("../../hooks/useUnreadMessages", () => ({
	__esModule: true,
	triggerUnreadRefresh: jest.fn(),
	useConversationListChanged: jest.fn(),
}));
jest.mock("../../components/Utils/chatCache", () => ({
	__esModule: true,
	getCachedPeerActivity: jest.fn(async () => new Map()),
}));
jest.mock("../../components/Chat/useConversationAttachments", () => ({
	__esModule: true,
	useConversationAttachments: () => mockAttachments,
}));
jest.mock("../../components/Chat/AttachmentPicker", () => {
	const { forwardRef } = jest.requireActual("react");
	return { __esModule: true, AttachmentPicker: forwardRef(() => null) };
});
jest.mock("../../components/Chat/AttachmentBubble", () => ({ __esModule: true, AttachmentBubble: () => null }));
jest.mock("../../components/Chat/AttachmentArchivePanel", () => ({ __esModule: true, AttachmentArchivePanel: () => null }));
jest.mock("../../components/Chat/ChatElsewhereNotice", () => ({ __esModule: true, ChatElsewhereNotice: () => null }));
jest.mock("../../components/Chat/ChatDiagPanel", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/Admin/Messages/RefundModal", () => ({ __esModule: true, default: () => null }));

const NOTICE = /Encrypted chat isn't available with this sign-in/;

describe.each([
	["client", ClientMessages, "Type a message..."],
	["lawyer", LawyerMessages, "Reply to client…"],
] as [string, ComponentType, string][])("the %s Messages page", (_role, Page, placeholder) => {
	const openThread = async () => {
		render(
			<MemoryRouter initialEntries={[`/messages?peer=${PEER_NPUB}`]}>
				<Page />
			</MemoryRouter>,
		);
		await screen.findByPlaceholderText(placeholder);
	};

	test("says why chat is off when it can't start", async () => {
		mockStatus = "unavailable";
		await openThread();
		expect(screen.getByText(NOTICE)).toBeInTheDocument();
	});

	test("says nothing about it while chat works", async () => {
		mockStatus = "open";
		await openThread();
		expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
	});
});
