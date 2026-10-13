// The new-message card in the client and lawyer layouts: says who wrote, opens that chat on
// click, and stays out of the way on the Messages page, whose list already updates itself.
jest.mock("../../components/Utils/nostrProfileCache", () => ({ readProfile: jest.fn() }));

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { NewMessageCard } from "../../components/Chat/NewMessageCard";
import { announceNewMessage } from "../../components/Chat/newMessageNotice";
import { readProfile } from "../../components/Utils/nostrProfileCache";

const SAUL = { peerHex: "aa".repeat(32), peerNpub: "npub1saulgoodman0000000000000000000000000000000000000000000" };

function CurrentLocation() {
	const location = useLocation();
	return <div data-testid="location">{location.pathname + location.search}</div>;
}

const renderAt = (path: string) =>
	render(
		<MemoryRouter initialEntries={[path]}>
			<NewMessageCard messagesPath="/messages" />
			<CurrentLocation />
		</MemoryRouter>,
	);

beforeEach(() => {
	(readProfile as jest.Mock).mockReturnValue({ meta: { display_name: "Saul Goodman" }, stale: false });
});

test("says who the message is from", () => {
	renderAt("/home");
	act(() => {
		announceNewMessage(SAUL);
	});
	expect(screen.getByText("Saul Goodman")).toBeInTheDocument();
	expect(screen.getByText(/sent you a message/)).toBeInTheDocument();
});

test("falls back to a short npub when their profile isn't loaded yet", () => {
	(readProfile as jest.Mock).mockReturnValue(null);
	renderAt("/home");
	act(() => {
		announceNewMessage(SAUL);
	});
	expect(screen.getByText(`${SAUL.peerNpub.slice(0, 12)}…`)).toBeInTheDocument();
});

test("clicking it opens that conversation", () => {
	renderAt("/home");
	act(() => {
		announceNewMessage(SAUL);
	});
	fireEvent.click(screen.getByText(/sent you a message/));
	expect(screen.getByTestId("location")).toHaveTextContent(`/messages?peer=${SAUL.peerNpub}`);
});

test("the close button hides it without opening the chat", async () => {
	renderAt("/home");
	act(() => {
		announceNewMessage(SAUL);
	});
	fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
	await waitFor(() => expect(screen.queryByText("Saul Goodman")).not.toBeInTheDocument());
	expect(screen.getByTestId("location")).toHaveTextContent("/home");
});

test("on the Messages page it takes the notice but shows nothing", () => {
	renderAt("/messages");
	let taken = false;
	act(() => {
		taken = announceNewMessage(SAUL);
	});
	expect(taken).toBe(true);
	expect(screen.queryByText("Saul Goodman")).not.toBeInTheDocument();
});
