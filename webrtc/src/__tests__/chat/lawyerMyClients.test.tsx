/**
 * The lawyer's Chat page lists booked clients they have no chat with under "My clients", groups
 * conversations under Lawyers and Clients, shows a client's booking (and a reschedule request) in
 * their thread, and only starts a chat when the lawyer presses Start chat.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider, getContrastRatio } from "@mui/material/styles";
import { chatSurfaces } from "../../components/Chat/chatSurfaces";
import { applyBranding, darkTheme, lightTheme } from "../../theme";
import api from "../../components/Utils/apiClient";
import LawyerMessages from "../../components/Admin/Messages/LawyerMessages";
import { showAlert } from "../../components/Utils/AlertContext";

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

const rescheduleRow = (slotId: number, npub: string) => ({
	id: 700 + slotId,
	slot_id: slotId,
	client_id: slotId,
	client_npub: npub,
	current_start_time: "2099-01-05T10:00:00Z",
	current_end_time: "2099-01-05T11:00:00Z",
	requested_start_time: "2099-01-08T14:00:00Z",
	requested_end_time: "2099-01-08T15:00:00Z",
	reason: null,
	created_at: "2098-12-30T10:00:00Z",
});

const mockGet = api.get as jest.Mock;
let rescheduleRequests: ReturnType<typeof rescheduleRow>[] = [];
let conversations = [conversationRow(1, COLLEAGUE, true), conversationRow(2, CHATTING_CLIENT, false)];

beforeEach(() => {
	conversations = [conversationRow(1, COLLEAGUE, true), conversationRow(2, CHATTING_CLIENT, false)];
	rescheduleRequests = [];
	(showAlert as jest.Mock).mockClear();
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
		if (url === "/db_api/lawyer_bookings/reschedule_requests") return { data: rescheduleRequests };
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

const rowIn = async (group: "Lawyers" | "Clients", npub: string) => {
	const list = within(await screen.findByRole("list", { name: group }));
	return (await list.findAllByRole("listitem")).find((r) => r.textContent?.includes(npub.slice(0, 10)))!;
};

it("groups conversations under Lawyers and Clients without tags", async () => {
	renderPage();
	expect(await rowIn("Lawyers", COLLEAGUE)).toBeDefined();
	expect(await rowIn("Clients", CHATTING_CLIENT)).toBeDefined();
	expect(screen.queryByText("Lawyer")).not.toBeInTheDocument();
	expect(screen.queryByText("Client")).not.toBeInTheDocument();
});

it("shows the booking banner in a client's thread with Open booking", async () => {
	renderPage();
	fireEvent.click(await rowIn("Clients", CHATTING_CLIENT));
	const banner = within(await screen.findByRole("region", { name: "Booking" }));
	expect(banner.getByText(/Confirmed/)).toBeInTheDocument();
	expect(banner.getByRole("link", { name: "Open booking" })).toHaveAttribute("href", "/admin/bookings/2");
});

it("shows no banner in a colleague's thread", async () => {
	renderPage();
	const row = await rowIn("Lawyers", COLLEAGUE);
	fireEvent.click(row);
	await waitFor(() => expect(row).toHaveAttribute("aria-current", "true"));
	expect(screen.queryByRole("region", { name: "Booking" })).not.toBeInTheDocument();
});

describe("when a client asked to reschedule", () => {
	beforeEach(() => {
		rescheduleRequests = [rescheduleRow(2, CHATTING_CLIENT)];
	});

	it("marks the client's row and highlights the banner", async () => {
		renderPage();
		const row = await rowIn("Clients", CHATTING_CLIENT);
		await waitFor(() => expect(within(row).getByText("Reschedule")).toBeInTheDocument());
		expect(within(await rowIn("Lawyers", COLLEAGUE)).queryByText("Reschedule")).not.toBeInTheDocument();

		fireEvent.click(row);
		const banner = within(await screen.findByRole("region", { name: "Booking" }));
		expect(banner.getByText(/Reschedule requested/)).toBeInTheDocument();
		expect(banner.getByText(/→/)).toBeInTheDocument();
		expect(banner.getByRole("link", { name: "Open booking" })).toHaveAttribute("href", "/admin/bookings/2");
	});

	it("announces the request once, when the thread opens", async () => {
		renderPage();
		const clientRow = await rowIn("Clients", CHATTING_CLIENT);
		await waitFor(() => expect(within(clientRow).getByText("Reschedule")).toBeInTheDocument());
		expect(showAlert).not.toHaveBeenCalled();

		fireEvent.click(clientRow);
		await waitFor(() => expect(showAlert).toHaveBeenCalledTimes(1));
		expect(showAlert).toHaveBeenCalledWith(expect.stringContaining("asked to reschedule"), "warning");

		const colleagueRow = await rowIn("Lawyers", COLLEAGUE);
		fireEvent.click(colleagueRow);
		await waitFor(() => expect(colleagueRow).toHaveAttribute("aria-current", "true"));
		fireEvent.click(clientRow);
		await waitFor(() => expect(clientRow).toHaveAttribute("aria-current", "true"));
		expect(showAlert).toHaveBeenCalledTimes(1);
	});
});

it("works without the reschedule list when it can't be loaded", async () => {
	mockGet.mockImplementation(async (url: string) => {
		if (url === "/api/chat/conversations") return { data: { conversations } };
		if (url === "/db_api/lawyer_bookings") return { data: [bookingRow(2, CHATTING_CLIENT, true)] };
		if (url === "/db_api/lawyer_bookings/reschedule_requests") throw new Error("forbidden");
		return { data: {} };
	});
	renderPage();
	fireEvent.click(await rowIn("Clients", CHATTING_CLIENT));
	const banner = within(await screen.findByRole("region", { name: "Booking" }));
	expect(banner.queryByText(/Reschedule requested/)).not.toBeInTheDocument();
	expect(showAlert).not.toHaveBeenCalled();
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
	await waitFor(() => expect(showAlert).toHaveBeenCalledWith("Chat started with Juan Reyes", "success"));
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
	await screen.findByRole("list", { name: "Lawyers" });
	expect(screen.queryByRole("region", { name: "My clients" })).not.toBeInTheDocument();
});

describe("with no conversation selected", () => {
	const NAVY = "#1f3a5f";
	const renderThemed = (theme: typeof darkTheme) =>
		render(
			<ThemeProvider theme={theme}>
				<MemoryRouter>
					<LawyerMessages />
				</MemoryRouter>
			</ThemeProvider>,
		);

	it("asks the lawyer to pick a chat and says how messages are protected", async () => {
		renderPage();
		expect(await screen.findByRole("heading", { name: "Select a conversation" })).toBeInTheDocument();
		expect(screen.getByText("Choose one from the list to view your messages.")).toBeInTheDocument();
		expect(screen.getByText("End-to-end encrypted. Only you and the other person can read these.")).toBeInTheDocument();
	});

	it("lifts a dark Host accent until the icon reads on the dark background", async () => {
		const theme = applyBranding(darkTheme, { accent_color: NAVY });
		renderThemed(theme);
		const ink = (await screen.findByTestId("chat-empty-icon")).getAttribute("color")!;
		expect(ink).not.toBe(NAVY);
		expect(getContrastRatio(ink, theme.palette.background.paper)).toBeGreaterThanOrEqual(3);
	});

	it("sits on the same white as an open chat", async () => {
		renderThemed(lightTheme);
		expect(await screen.findByTestId("chat-empty-pane")).toHaveStyle({ backgroundColor: chatSurfaces(lightTheme).thread });
	});

	it("keeps the Host accent exactly when it already reads on the background", async () => {
		renderThemed(applyBranding(lightTheme, { accent_color: NAVY }));
		expect((await screen.findByTestId("chat-empty-icon")).getAttribute("color")).toBe(NAVY);
	});
});
