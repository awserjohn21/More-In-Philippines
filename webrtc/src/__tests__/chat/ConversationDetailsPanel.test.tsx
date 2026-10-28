// The panel the folder icon opens beside a Messages conversation: its files and how the chat is
// protected. The wording must match the transport, so a platform-readable chat never claims
// end-to-end encryption.
let mockTransport = "mls";
jest.mock("../../config/api", () => ({
	...jest.requireActual("../../test/apiConfigMock"),
	get CHAT_TRANSPORT() {
		return mockTransport;
	},
}));
jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(() => ({ signerType: "nsec", nsec: "nsec1xxx" })),
}));
jest.mock("../../components/Chat/AttachmentArchivePanel", () => ({
	__esModule: true,
	AttachmentArchivePanel: () => null,
	AttachmentArchiveList: ({ rows }: { rows: unknown[] }) => <div>{rows.length} files listed</div>,
}));

import { fireEvent, render, screen, within } from "@testing-library/react";
import { ConversationDetailsPanel } from "../../components/Chat/ConversationDetailsPanel";
import type { ArchiveRow } from "../../components/Utils/attachmentArchive";

function renderPanel() {
	const onClose = jest.fn();
	const onRefresh = jest.fn(async () => {});
	render(
		<ConversationDetailsPanel
			conversationName="Phoenix Wright"
			onClose={onClose}
			rows={[{} as ArchiveRow, {} as ArchiveRow]}
			loading={false}
			error={null}
			onRefresh={onRefresh}
			decryptAttachment={jest.fn()}
		/>,
	);
	return { onClose, onRefresh, panel: screen.getByRole("complementary", { name: "Files and details" }) };
}

beforeEach(() => {
	mockTransport = "mls";
});

test("names the conversation and lists its files", () => {
	const { panel } = renderPanel();
	expect(within(panel).getByText("Phoenix Wright")).toBeInTheDocument();
	expect(within(panel).getByText("2 files listed")).toBeInTheDocument();
});

test("an end-to-end chat says so and opens the explainer", () => {
	const { panel } = renderPanel();
	expect(within(panel).getByText("Messages are end-to-end encrypted")).toBeInTheDocument();
	fireEvent.click(within(panel).getByRole("button", { name: "How your chat is protected" }));
	expect(screen.getByRole("dialog")).toHaveTextContent("How your chat is protected");
});

test("a platform-readable chat does not claim end-to-end encryption", () => {
	mockTransport = "websocket";
	const { panel } = renderPanel();
	expect(within(panel).getByText("Messages are encrypted at rest on the server")).toBeInTheDocument();
	expect(within(panel).queryByText(/end-to-end/i)).not.toBeInTheDocument();
	expect(within(panel).queryByRole("button", { name: "How your chat is protected" })).not.toBeInTheDocument();
});

test("closes and refreshes the files", () => {
	const { panel, onClose, onRefresh } = renderPanel();
	fireEvent.click(within(panel).getByRole("button", { name: "Refresh files" }));
	expect(onRefresh).toHaveBeenCalledTimes(1);
	fireEvent.click(within(panel).getByRole("button", { name: "Close details" }));
	expect(onClose).toHaveBeenCalledTimes(1);
});
