// "How your chat is protected": a link beside the encryption label that anyone can open, whether
// they signed in with their private key or a Nostr extension.
let mockAccountInfo: Record<string, unknown> = {};
jest.mock("../../components/Utils/AuthContext", () => ({ getNamespacedAccountInfo: jest.fn(() => mockAccountInfo) }));

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ChatSecurityLink } from "../../components/Chat/ChatSecurityLink";

const openDialog = () => {
	render(<ChatSecurityLink />);
	fireEvent.click(screen.getByRole("button", { name: "How your chat is protected" }));
	return screen.getByRole("dialog");
};

test("a private-key user can open it, and their own section is marked", () => {
	mockAccountInfo = { signerType: "nsec", nsec: "nsec1xxx" };
	const dialog = openDialog();
	expect(dialog).toHaveTextContent("How your chat is protected");
	expect(dialog).toHaveTextContent("End-to-end encrypted");
	const own = within(dialog).getByRole("region", { name: "Signed in with your private key" });
	expect(own).toHaveTextContent("This is you");
	expect(within(dialog).getByRole("region", { name: "Signed in with a Nostr extension (like nos2x)" })).not.toHaveTextContent(
		"This is you",
	);
});

test("an extension user sees every pop-up and what to click, marked as theirs", () => {
	mockAccountInfo = { signerType: "nip-07", pubkey: "e".repeat(64) };
	const dialog = openDialog();
	const own = within(dialog).getByRole("region", { name: "Signed in with a Nostr extension (like nos2x)" });
	expect(own).toHaveTextContent("This is you");
	for (const label of ["sign kind 30443", "decrypt", "encrypt", "sign kind 13", "sign kind 24242"]) {
		expect(own).toHaveTextContent(label);
	}
	expect(own).toHaveTextContent("authorize kind 30443 forever");
});

test("closes with Got it", async () => {
	mockAccountInfo = { signerType: "nsec", nsec: "nsec1xxx" };
	openDialog();
	fireEvent.click(screen.getByRole("button", { name: "Got it" }));
	await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

// Sits beside the END-TO-END ENCRYPTED label as a small icon, like the connection-details one.
test("is an icon button with a hover label, not a text link", () => {
	mockAccountInfo = { signerType: "nsec", nsec: "nsec1xxx" };
	render(<ChatSecurityLink />);
	const button = screen.getByRole("button", { name: "How your chat is protected" });
	expect(button.textContent).toBe("");
	expect(button.querySelector("svg")).not.toBeNull();
});

// Sits beside the END-TO-END ENCRYPTED label as a small icon, like the connection-details one.
test("is an icon button with a hover label, not a text link", () => {
	mockAccountInfo = { signerType: "nsec", nsec: "nsec1xxx" };
	render(<ChatSecurityLink />);
	const button = screen.getByRole("button", { name: "How your chat is protected" });
	expect(button.textContent).toBe("");
	expect(button.querySelector("svg")).not.toBeNull();
});

// In the conversation's details panel it reads as a labelled text button, opening the same explainer.
test("the text variant shows its label and opens the same explainer", () => {
	mockAccountInfo = { signerType: "nsec", nsec: "nsec1xxx" };
	render(<ChatSecurityLink variant="text" />);
	const button = screen.getByRole("button", { name: "How your chat is protected" });
	expect(button).toHaveTextContent("How your chat is protected");
	fireEvent.click(button);
	expect(screen.getByRole("dialog")).toHaveTextContent("How your chat is protected");
});
