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

test("on a computer it sits at the top right, under the top bar", () => {
	renderAt("/home");
	act(() => {
		announceNewMessage(SAUL);
	});
	expect(screen.getByRole("status").closest(".MuiSnackbar-root")).toHaveClass("MuiSnackbar-anchorOriginTopRight");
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

// Several messages from the same person become one card that counts them, instead of a
// card that looks like a single message each time.
describe("counting messages from the same person", () => {
	const KIM = { peerHex: "bb".repeat(32), peerNpub: "npub1kimwexler000000000000000000000000000000000000000000000" };

	beforeEach(() => {
		(readProfile as jest.Mock).mockImplementation((hex: string) => ({
			meta: { display_name: hex === KIM.peerHex ? "Kim Wexler" : "Saul Goodman" },
			stale: false,
		}));
	});

	test("two messages from Saul say 2 messages", () => {
		renderAt("/home");
		act(() => {
			announceNewMessage(SAUL);
			announceNewMessage(SAUL);
		});
		expect(screen.getByText(/sent you 2 messages/)).toBeInTheDocument();
	});

	test("a message from someone else starts a fresh card for them", () => {
		renderAt("/home");
		act(() => {
			announceNewMessage(SAUL);
			announceNewMessage(SAUL);
			announceNewMessage(KIM);
		});
		expect(screen.getByText("Kim Wexler")).toBeInTheDocument();
		expect(screen.getByText(/sent you a message/)).toBeInTheDocument();
	});

	test("after the card is closed, the next message from Saul counts from one again", async () => {
		renderAt("/home");
		act(() => {
			announceNewMessage(SAUL);
			announceNewMessage(SAUL);
		});
		fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(screen.queryByText("Saul Goodman")).not.toBeInTheDocument());
		act(() => {
			announceNewMessage(SAUL);
		});
		expect(screen.getByText(/sent you a message/)).toBeInTheDocument();
	});
});
