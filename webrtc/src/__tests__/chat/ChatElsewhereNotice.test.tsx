// What a tab shows where chat would be while another tab of the same account owns chat.
jest.mock("../../components/Chat/chatTabLock", () => ({
	takeOverChat: jest.fn(async () => {}),
}));

import { fireEvent, render, screen } from "@testing-library/react";
import { ChatElsewhereNotice } from "../../components/Chat/ChatElsewhereNotice";
import { useChatOwnership } from "../../components/Chat/chatOwnership";
import { takeOverChat } from "../../components/Chat/chatTabLock";

beforeEach(() => jest.clearAllMocks());
afterEach(() => useChatOwnership.setState({ status: "off" }));

test("says chat is open in another tab and moves it here on Use it here", () => {
	useChatOwnership.setState({ status: "elsewhere" });
	render(<ChatElsewhereNotice />);
	expect(screen.getByText("Chat is open in another tab.")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Use it here" }));
	expect(takeOverChat).toHaveBeenCalledTimes(1);
});

test("while moving, says so and offers no button", () => {
	useChatOwnership.setState({ status: "taking-over" });
	render(<ChatElsewhereNotice />);
	expect(screen.getByText("Moving chat to this tab…")).toBeInTheDocument();
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("shows nothing in the tab that owns chat", () => {
	useChatOwnership.setState({ status: "owner" });
	const { container } = render(<ChatElsewhereNotice />);
	expect(container).toBeEmptyDOMElement();
});
