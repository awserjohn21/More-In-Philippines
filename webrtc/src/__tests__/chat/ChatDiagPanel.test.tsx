// The room chat's diagnostics panel, reused on the 1:1 Messages pages to show a split chat:
// the chat sitting on one encrypted group while the other person writes in another.

jest.mock("../../config/api", () => ({ ROOM_CHAT_TRANSPORT: "yjs", CHAT_TRANSPORT: "mls" }));
jest.mock("../../components/Utils/mlsTransport", () => ({ getRelayConnectionStatus: () => [] }));
jest.mock("../../components/Utils/mlsEngineShared", () => ({ getKeyPackagePublishedAt: () => null }));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
	convertToHex: (npub: string) => npub.replace("npub", "hex"),
}));

import { render, screen } from "@testing-library/react";
import ChatDiagPanel from "../../components/Chat/ChatDiagPanel";
import { setChatDiagVisible } from "../../components/Chat/chatDiagVisibility";
import {
	forgetChatLine,
	recordChatGroupChoice,
	recordChatStage,
	recordChatStrayMessage,
} from "../../components/Utils/chatDiagnostics";

const PEERS = [{ npub: "npubLAWYER2", label: "Lawyer 2" }];

beforeEach(() => setChatDiagVisible(true));
afterEach(() => {
	setChatDiagVisible(false);
	forgetChatLine("hexLAWYER2");
});

test("in 1:1 mode it shows when 1:1 chat uses MLS, and calls out a split chat", async () => {
	recordChatStage("hexLAWYER2", "open", { groupId: "aaaa1111" });
	recordChatGroupChoice("hexLAWYER2", "recorded", 2);
	recordChatStrayMessage("hexLAWYER2", "bbbb2222");

	render(<ChatDiagPanel peers={PEERS} kind="dm" />);

	expect(await screen.findByText("split")).toBeInTheDocument();
	expect(screen.getByText(/different encrypted group/)).toBeInTheDocument();
	expect(screen.getByText(/bbbb2222/)).toBeInTheDocument();
});

test("in room mode it still follows the room chat's transport", () => {
	recordChatStage("hexLAWYER2", "open", { groupId: "aaaa1111" });

	const { container } = render(<ChatDiagPanel peers={PEERS} />);

	expect(container).toBeEmptyDOMElement();
});
