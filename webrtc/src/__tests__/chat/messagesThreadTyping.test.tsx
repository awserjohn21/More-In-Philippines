/**
 * Typing a reply must not redraw every bubble in the thread: in a long conversation that made
 * each keystroke lag. MessageMeta (the time and ticks under each bubble) is counted as a proxy
 * for "this bubble was drawn again".
 */
import type { ComponentType } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ChatMessage } from "../../components/Utils/chatSocket";
import ClientMessages from "../../components/Client/ClientMessages";
import LawyerMessages from "../../components/Admin/Messages/LawyerMessages";

const PEER_NPUB = "npub1peerxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";

const mockMetaRender = jest.fn();
const mockRetry = jest.fn();
const mockDecrypt = jest.fn();
const mockAttachments = { status: null, loading: false, error: null, refresh: jest.fn(), withdrawnCount: 0 };
let mockMessages: ChatMessage[] = [];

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
									last_message_at: "2026-10-20T06:00:00Z",
									last_message_body: "A very long message that has to stop at the edge of the conversation list with an ellipsis instead of running off it",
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
		messages: mockMessages,
		status: "open",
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
jest.mock("../../components/Chat/MessageMeta", () => ({
	__esModule: true,
	default: (props: unknown) => {
		mockMetaRender(props);
		return null;
	},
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

const fiftyMessages = (): ChatMessage[] =>
	Array.from({ length: 50 }, (_, i) => ({
		id: `m${i}`,
		conversation_id: 7,
		sender_user_id: i % 2 ? "peerhex" : "own",
		body: `message ${i}`,
		created_at: new Date(2026, 9, 1, 9, i).toISOString(),
		status: i % 2 ? undefined : "sent",
	}));

describe.each([
	["client", ClientMessages, "Type a message..."],
	["lawyer", LawyerMessages, "Reply to client…"],
] as [string, ComponentType, string][])("the %s Messages page", (_role, Page, placeholder) => {
	beforeEach(() => {
		mockMessages = fiftyMessages();
		mockMetaRender.mockClear();
	});

	const openThread = async () => {
		render(
			<MemoryRouter initialEntries={[`/messages?peer=${PEER_NPUB}`]}>
				<Page />
			</MemoryRouter>,
		);
		await screen.findByText("message 49");
		return screen.getByPlaceholderText(placeholder);
	};

	test("typing a reply does not redraw the bubbles", async () => {
		const reply = await openThread();
		const drawn = mockMetaRender.mock.calls.length;
		expect(drawn).toBeGreaterThanOrEqual(50);

		fireEvent.change(reply, { target: { value: "h" } });
		fireEvent.change(reply, { target: { value: "he" } });
		expect(screen.getByDisplayValue("he")).toBeInTheDocument();
		expect(mockMetaRender.mock.calls.length).toBe(drawn);
	});

	test("a message that changes, such as a new tick, is still drawn again", async () => {
		const reply = await openThread();
		mockMessages = mockMessages.map((m, i) => (i === 0 ? { ...m, status: "delivered" } : m));
		fireEvent.change(reply, { target: { value: "h" } });
		expect(mockMetaRender).toHaveBeenCalledWith(expect.objectContaining({ status: "delivered" }));
	});
});

test("the client's conversation preview is a block, so a long one ends in an ellipsis", async () => {
	// MUI's caption variant is an inline <span>, and noWrap's text-overflow cannot cut an inline box.
	render(
		<MemoryRouter initialEntries={["/messages"]}>
			<ClientMessages />
		</MemoryRouter>,
	);
	const preview = await screen.findByText(/A very long message that has to stop/);
	expect(preview).toHaveClass("MuiTypography-noWrap");
	expect(preview).toHaveStyle({ display: "block" });
});
