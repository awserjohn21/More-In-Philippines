// The npub beside the person's name in Messages: short enough not to crowd the header, and one
// click copies the whole key.
const mockCopy = jest.fn();
jest.mock("../../components/Utils/clipboard", () => ({ copyTextToClipboard: (...args: unknown[]) => mockCopy(...args) }));

import { fireEvent, render, screen } from "@testing-library/react";
import { PeerNpubCopy } from "../../components/Chat/PeerNpubCopy";
import { shortNpub } from "../../components/Utils/npubDisplay";

const NPUB = "npub1q8x4vez7w3hk2ldj9r0n5p6s8t4c3m2a7u6e5g9f0y8x7w6v5zk7k2m";

const button = () => screen.getByRole("button", { name: "Copy Phoenix Wright's npub" });

test("shows the shortened npub, never the whole key", () => {
	render(<PeerNpubCopy npub={NPUB} name="Phoenix Wright" />);
	expect(button()).toHaveTextContent(shortNpub(NPUB));
	expect(screen.queryByText(NPUB)).not.toBeInTheDocument();
});

test("copies the whole npub and says it was copied", async () => {
	mockCopy.mockResolvedValue(true);
	render(<PeerNpubCopy npub={NPUB} name="Phoenix Wright" />);
	fireEvent.click(button());
	expect(mockCopy).toHaveBeenCalledWith(NPUB);
	expect(await screen.findByText("Copied")).toBeInTheDocument();
});

test("says so when the copy fails instead of claiming it worked", async () => {
	mockCopy.mockResolvedValue(false);
	render(<PeerNpubCopy npub={NPUB} name="Phoenix Wright" />);
	fireEvent.click(button());
	expect(await screen.findByText("Couldn't copy")).toBeInTheDocument();
	expect(screen.queryByText("Copied")).not.toBeInTheDocument();
});
