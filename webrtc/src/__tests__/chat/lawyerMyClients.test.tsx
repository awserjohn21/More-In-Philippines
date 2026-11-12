/**
 * The lawyer's Chat page lists booked clients they have no chat with under "My clients", tags
 * each conversation Lawyer or Client, and only starts a chat when the lawyer presses Start chat.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import api from "../../components/Utils/apiClient";
import LawyerMessages from "../../components/Admin/Messages/LawyerMessages";

const COLLEAGUE = "npub1colleaguexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const CHATTING_CLIENT = "npub1chattingxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const BOOKED_CLIENT = "npub1bookedxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const PENDING_CLIENT = "npub1pendingxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";

const conversationRow = (id: number, npub: string, isLawyer: boolean) => ({
	conversation_id: id,
	peer_user_id: id,
	peer_npub: npub,
	peer_profile_pic: null,
	peer_is_lawyer: isLawyer,
	last_message_at: null,
	last_message_body: null,
	last_message_sender_user_id: null,
	unread_count: 0,
});

const bookingRow = (id: number, npub: string, confirmed: boolean) => ({
	id,
	client_id: id,
	client_npub: npub,
	matter_id: 40 + id,
	start_time: "2099-01-05T10:00:00Z",
	end_time: "2099-01-05T11:00:00Z",
	status: "booked",
	attorney_confirmed: confirmed,
});

jest.mock("../../config/api", () => ({
	...jest.requireActual("../../test/apiConfigMock"),
	CHAT_TRANSPORT: "mls",
}));
jest.mock("../../components/Utils/apiClient", () => ({
	__esModule: true,
	default: { get: jest.fn(), post: jest.fn(async () => ({ data: {} })) },
	extractApiError: jest.fn(() => "error"),
}));
jest.mock("../../components/Utils/AlertContext", () => ({
	__esModule: true,
	showAlert: jest.fn(),
	showConfirm: jest.fn(async () => true),
}));
jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(() => ({})),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	__esModule: true,
	DEFAULT_RELAYS: [],
	convertToHex: (npub: string) => `hex-${npub}`,
	fetchMetadata: jest.fn(async () => null),
	fetchMetadataMany: jest.fn(async () => new Map([["hex-npub1bookedxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", { name: "Juan Reyes" }]])),
	resolveDisplayName: (meta: { name?: string } | null | undefined) => meta?.name,
}));
jest.mock("../../hooks/useChat", () => ({
	__esModule: true,
	useChat: () => ({
		messages: [],
		status: "open",
		error: null,
		sendMessage: jest.fn(),
		retryMessage: jest.fn(),
		hasUnsent: false,
		resolvedPeerId: "peerhex",
		prepareAttachment: jest.fn(),
		decryptAttachment: jest.fn(),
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
	useConversationAttachments: () => ({ status: null, loading: false, error: null, refresh: jest.fn(), withdrawnCount: 0 }),
}));
jest.mock("../../components/Chat/MessageMeta", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/Chat/AttachmentPicker", () => {
	const { forwardRef } = jest.requireActual("react");
	return { __esModule: true, AttachmentPicker: forwardRef(() => null) };
});
jest.mock("../../components/Chat/AttachmentBubble", () => ({ __esModule: true, AttachmentBubble: () => null }));
jest.mock("../../components/Chat/AttachmentArchivePanel", () => ({ __esModule: true, AttachmentArchivePanel: () => null }));
jest.mock("../../components/Chat/ConversationDetailsPanel", () => ({ __esModule: true, ConversationDetailsPanel: () => null }));
jest.mock("../../components/Chat/ChatSignerNotice", () => ({ __esModule: true, ChatSignerNotice: () => null }));
jest.mock("../../components/Chat/ChatElsewhereNotice", () => ({ __esModule: true, ChatElsewhereNotice: () => null }));
jest.mock("../../components/Chat/ChatDiagPanel", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/Admin/Messages/RefundModal", () => ({ __esModule: true, default: () => null }));

const mockGet = api.get as jest.Mock;
let conversations = [conversationRow(1, COLLEAGUE, true), conversationRow(2, CHATTING_CLIENT, false)];

beforeEach(() => {
	conversations = [conversationRow(1, COLLEAGUE, true), conversationRow(2, CHATTING_CLIENT, false)];
	mockGet.mockReset();
	mockGet.mockImplementation(async (url: string) => {
		if (url === "/api/chat/conversations") return { data: { conversations } };
		if (url === "/db_api/lawyer_bookings") {
			return {
				data: [
					bookingRow(2, CHATTING_CLIENT, true),
					bookingRow(3, BOOKED_CLIENT, true),
					bookingRow(4, PENDING_CLIENT, false),
				],
			};
		}
		if (url === `/api/chat/conversations/with/${BOOKED_CLIENT}`) {
			conversations = [...conversations, conversationRow(3, BOOKED_CLIENT, false)];
			return { data: { conversation_id: 3 } };
		}
		return { data: {} };
	});
	(window.matchMedia as jest.Mock).mockImplementation((query: string) => ({
		matches: query.includes("min-width"),
		media: query,
		onchange: null,
		addListener: jest.fn(),
		removeListener: jest.fn(),
		addEventListener: jest.fn(),
		removeEventListener: jest.fn(),
		dispatchEvent: jest.fn(),
	}));
});

const renderPage = () =>
	render(
		<MemoryRouter>
			<LawyerMessages />
		</MemoryRouter>,
	);

const myClients = async () => within(await screen.findByRole("region", { name: "My clients" }));

it("lists only verified-booking clients the lawyer has no chat with yet", async () => {
	renderPage();
	const section = await myClients();
	expect(await section.findByRole("button", { name: /Juan Reyes/ })).toBeInTheDocument();
	expect(section.getAllByRole("button")).toHaveLength(1);
});

it("tags each conversation Lawyer or Client", async () => {
	renderPage();
	const list = within(await screen.findByRole("list", { name: "Conversations" }));
	const rows = await list.findAllByRole("listitem");
	const rowFor = (npub: string) => rows.find((r) => r.textContent?.includes(npub.slice(0, 10)))!;
	expect(within(rowFor(COLLEAGUE)).getByText("Lawyer")).toBeInTheDocument();
	expect(within(rowFor(CHATTING_CLIENT)).getByText("Client")).toBeInTheDocument();
});

it("shows the client's card on click and starts the chat only on Start chat", async () => {
	renderPage();
	const section = await myClients();
	fireEvent.click(await section.findByRole("button", { name: /Juan Reyes/ }));

	const card = within(await screen.findByRole("region", { name: "Juan Reyes" }));
	expect(card.getByText("Confirmed sessions")).toBeInTheDocument();
	expect(card.getByRole("link", { name: "Open client file" })).toHaveAttribute("href", "/admin/clients?matter=43");
	expect(mockGet).not.toHaveBeenCalledWith(`/api/chat/conversations/with/${BOOKED_CLIENT}`);

	fireEvent.click(card.getByRole("button", { name: "Start chat" }));
	await waitFor(() => expect(mockGet).toHaveBeenCalledWith(`/api/chat/conversations/with/${BOOKED_CLIENT}`));
	// Once the chat exists the client moves into Conversations, so My clients has no one left.
	await waitFor(() => expect(screen.queryByRole("region", { name: "My clients" })).not.toBeInTheDocument());
});

it("shows no My clients section when the bookings can't be loaded", async () => {
	mockGet.mockImplementation(async (url: string) => {
		if (url === "/api/chat/conversations") return { data: { conversations } };
		if (url === "/db_api/lawyer_bookings") throw new Error("forbidden");
		return { data: {} };
	});
	renderPage();
	await screen.findByRole("list", { name: "Conversations" });
	expect(screen.queryByRole("region", { name: "My clients" })).not.toBeInTheDocument();
});
