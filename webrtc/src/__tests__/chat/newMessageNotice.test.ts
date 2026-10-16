// How MlsPresence (outside the router) hands a new message to the card inside the client and
// lawyer layouts, and learns whether any card took it.
import { renderHook } from "@testing-library/react";
import { announceNewMessage, useNewMessageAnnouncements } from "../../components/Chat/newMessageNotice";

const SAUL = { peerHex: "aa".repeat(32), peerNpub: "npub1saul" };

test("with nothing on screen to show it, nobody takes the notice", () => {
	expect(announceNewMessage(SAUL)).toBe(false);
});

test("a mounted card takes the notice and gets who it's from", () => {
	const handler = jest.fn();
	const { unmount } = renderHook(() => useNewMessageAnnouncements(handler));

	expect(announceNewMessage(SAUL)).toBe(true);
	expect(handler).toHaveBeenCalledWith(SAUL);

	unmount();
	expect(announceNewMessage(SAUL)).toBe(false);
});
