// The unread count in the browser tab title, so a message isn't missed while MoreInLaw sits in
// a background tab.
import { renderHook } from "@testing-library/react";
import { pageTitle, useUnreadInTitle, useUnreadTitleCount } from "../../components/Chat/unreadTitle";

afterEach(() => useUnreadTitleCount.setState({ unread: 0 }));

test.each([
	[0, "MoreInLaw"],
	[2, "(2) MoreInLaw"],
	[150, "(99+) MoreInLaw"],
])("with %i unread the title is %s", (unread, title) => {
	expect(pageTitle("MoreInLaw", unread)).toBe(title);
});

test("the top bar's count reaches the title, and leaving the portal clears it", () => {
	const { rerender, unmount } = renderHook(({ count }) => useUnreadInTitle(count), { initialProps: { count: 3 } });
	expect(useUnreadTitleCount.getState().unread).toBe(3);

	rerender({ count: 5 });
	expect(useUnreadTitleCount.getState().unread).toBe(5);

	unmount();
	expect(useUnreadTitleCount.getState().unread).toBe(0);
});
