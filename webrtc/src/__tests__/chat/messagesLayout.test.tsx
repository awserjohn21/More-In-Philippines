/**
 * Layout of the client and lawyer Messages pages: the npub sits beside the person's name and
 * copies on click, the folder opens a details panel beside the chat instead of over it, and the
 * extension tip sits at the top of the chat rather than pushing the message box up.
 */
import type { ComponentType } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { buildTheme } from "../../theme";
import { chatSurfaces } from "../../components/Chat/chatSurfaces";
import type { ChatMessage } from "../../components/Utils/chatSocket";
import ClientMessages from "../../components/Client/ClientMessages";
import LawyerMessages from "../../components/Admin/Messages/LawyerMessages";
import { shortNpub } from "../../components/Utils/npubDisplay";

const PEER_NPUB = "npub1peerxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const mockAttachments = { status: null, loading: false, error: null, refresh: jest.fn(), withdrawnCount: 0 };
let mockMessages: ChatMessage[] = [];
let mockGate: Record<string, unknown> = {};

jest.mock("../../config/api", () => ({
	...jest.requireActual("../../test/apiConfigMock"),
	CHAT_TRANSPORT: "mls",
}));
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
				: url.startsWith("/api/chat/gate/")
					? { data: mockGate }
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
jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(() => ({})),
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
	useChat: () => ({
		messages: mockMessages,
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
	useConversationAttachments: () => mockAttachments,
}));
jest.mock("../../components/Chat/MessageMeta", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/Chat/AttachmentPicker", () => {
	const { forwardRef } = jest.requireActual("react");
	return { __esModule: true, AttachmentPicker: forwardRef(() => null) };
});
jest.mock("../../components/Chat/AttachmentBubble", () => ({ __esModule: true, AttachmentBubble: () => null }));
jest.mock("../../components/Chat/AttachmentArchivePanel", () => ({ __esModule: true, AttachmentArchivePanel: () => null }));
jest.mock("../../components/Chat/ConversationDetailsPanel", () => ({
	__esModule: true,
	ConversationDetailsPanel: ({ conversationName }: { conversationName: string }) => (
		<aside aria-label="Files and details">{conversationName}</aside>
	),
}));
jest.mock("../../components/Chat/ChatSignerNotice", () => ({ __esModule: true, ChatSignerNotice: () => <div>EXTENSION TIP</div> }));
jest.mock("../../components/Chat/ChatElsewhereNotice", () => ({ __esModule: true, ChatElsewhereNotice: () => null }));
jest.mock("../../components/Chat/ChatDiagPanel", () => ({ __esModule: true, default: () => null }));

const threeMessages = (): ChatMessage[] =>
	Array.from({ length: 3 }, (_, i) => ({
		id: `m${i}`,
		conversation_id: 7,
		sender_user_id: i % 2 ? "peerhex" : "own",
		body: `message ${i}`,
		created_at: new Date(2026, 9, 1, 9, i).toISOString(),
		status: "sent",
	}));

const follows = (first: Element, second: Element) =>
	Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe.each([
	["client", ClientMessages],
	["lawyer", LawyerMessages],
] as [string, ComponentType][])("the %s Messages page", (_role, Page) => {
	beforeEach(() => {
		mockMessages = threeMessages();
		mockGate = {};
		// A wide desktop: the details panel only docks at lg and up.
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

	const openThread = async (theme = buildTheme("light")) => {
		render(
			<ThemeProvider theme={theme}>
				<MemoryRouter initialEntries={[`/messages?peer=${PEER_NPUB}`]}>
					<Page />
				</MemoryRouter>
			</ThemeProvider>,
		);
		await screen.findByText("message 0");
	};

	test("shows the npub beside the name, shortened, as a copy button", async () => {
		await openThread();
		const copy = screen.getByRole("button", { name: /^Copy .+'s npub$/ });
		expect(copy).toHaveTextContent(shortNpub(PEER_NPUB));
		expect(screen.queryByText(PEER_NPUB)).not.toBeInTheDocument();
	});

	test("the folder opens and closes the details panel beside the chat", async () => {
		await openThread();
		const folder = screen.getByRole("button", { name: "Files in this conversation" });
		expect(screen.queryByRole("complementary", { name: "Files and details" })).not.toBeInTheDocument();

		fireEvent.click(folder);
		expect(screen.getByRole("complementary", { name: "Files and details" })).toBeInTheDocument();
		expect(folder).toHaveAttribute("aria-pressed", "true");

		fireEvent.click(folder);
		expect(screen.queryByRole("complementary", { name: "Files and details" })).not.toBeInTheDocument();
		expect(folder).toHaveAttribute("aria-pressed", "false");
	});

	test("marks the open conversation as the current one in the list", async () => {
		await openThread();
		const current = document.querySelectorAll('[aria-current="true"]');
		expect(current).toHaveLength(1);
		expect(current[0]).toHaveTextContent(/npub1peer/);
	});

	test.each(["light", "dark"] as const)("the conversation list sits on the sidebar tint (%s)", async (mode) => {
		const theme = buildTheme(mode);
		await openThread(theme);
		const sidebar = screen.getByTestId("chat-sidebar");
		expect(sidebar).toHaveStyle({ backgroundColor: chatSurfaces(theme).sidebar });
	});

	test.each(["light", "dark"] as const)("the chat header is set apart by a shadow, not a line (%s)", async (mode) => {
		const theme = buildTheme(mode);
		await openThread(theme);
		const header = screen.getByTestId("chat-thread-header");
		expect(getComputedStyle(header).borderBottomStyle).not.toBe("solid");
		expect(getComputedStyle(screen.getByTestId("chat-list-header")).borderBottomStyle).not.toBe("solid");
		expect(header).toHaveStyle({ boxShadow: chatSurfaces(theme).headerShadow });
	});

	test("the open conversation is shaded with the selected tint", async () => {
		const theme = buildTheme("light");
		await openThread(theme);
		expect(document.querySelector('[aria-current="true"]')).toHaveStyle({ backgroundColor: chatSurfaces(theme).selected });
	});

	test("the encryption label reads in sentence case", async () => {
		await openThread();
		expect(screen.getByText("End-to-end encrypted")).toBeInTheDocument();
		expect(screen.queryByText("END-TO-END ENCRYPTED")).not.toBeInTheDocument();
	});

	test("the extension tip sits at the top of the chat, above the messages", async () => {
		await openThread();
		expect(follows(screen.getByText("EXTENSION TIP"), screen.getByText("message 0"))).toBe(true);
	});
});

// Refunds moved to the bell and the booking page, so the thread has no Refund button.
test("the lawyer page keeps its own extras: live status and the Invoice and Contract buttons", async () => {
	mockMessages = threeMessages();
	render(
		<MemoryRouter initialEntries={[`/messages?peer=${PEER_NPUB}`]}>
			<LawyerMessages />
		</MemoryRouter>,
	);
	await screen.findByText("message 0");
	expect(screen.getByText("Encrypted")).toBeInTheDocument();
	for (const label of ["Invoice", "Contract"]) {
		expect(screen.getByText(label)).toBeInTheDocument();
	}
	expect(screen.queryByText("Refund")).not.toBeInTheDocument();
});
