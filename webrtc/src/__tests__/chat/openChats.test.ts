// Which 1:1 chats are on screen, so the "New message received" pop-up can skip the one the
// user is already looking at.
import { isChatOpenWith, markChatOpen } from "../../components/Chat/openChats";

test("a chat counts as open between marking and unmarking", () => {
	expect(isChatOpenWith("aa")).toBe(false);
	const unmark = markChatOpen("aa");
	expect(isChatOpenWith("aa")).toBe(true);
	expect(isChatOpenWith("bb")).toBe(false);
	unmark();
	expect(isChatOpenWith("aa")).toBe(false);
});

test("two screens showing the same person don't clear each other", () => {
	const unmarkDrawer = markChatOpen("aa");
	const unmarkPage = markChatOpen("aa");
	unmarkDrawer();
	expect(isChatOpenWith("aa")).toBe(true);
	unmarkPage();
	expect(isChatOpenWith("aa")).toBe(false);
});

test("unmarking twice doesn't close another screen's mark", () => {
	const unmarkDrawer = markChatOpen("aa");
	const unmarkPage = markChatOpen("aa");
	unmarkDrawer();
	unmarkDrawer();
	expect(isChatOpenWith("aa")).toBe(true);
	unmarkPage();
});
