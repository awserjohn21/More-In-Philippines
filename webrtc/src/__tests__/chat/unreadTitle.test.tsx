// The unread count in the browser tab title, so a message isn't missed while MoreInLaw sits in
// a background tab.
import { renderHook } from "@testing-library/react";
import { pageTitle, usePageTitle, useUnreadInTitle, useUnreadTitleCount } from "../../components/Chat/unreadTitle";

afterEach(() => useUnreadTitleCount.setState({ unread: 0, label: null }));

test.each([
	[0, "MoreInLaw"],
	[2, "(2) MoreInLaw"],
	[150, "(99+) MoreInLaw"],
])("with %i unread the title is %s", (unread, title) => {
	expect(pageTitle("MoreInLaw", unread)).toBe(title);
});

test.each([
	[0, "Schedule - MoreInLaw"],
	[2, "(2) Schedule - MoreInLaw"],
	[150, "(99+) Schedule - MoreInLaw"],
])("with a page label and %i unread the title is %s", (unread, title) => {
	expect(pageTitle("MoreInLaw", unread, "Schedule")).toBe(title);
});

test("a null label leaves the title as the product name", () => {
	expect(pageTitle("MoreInLaw", 0, null)).toBe("MoreInLaw");
});

test("a page's label reaches the title, follows changes, and clears when the page unmounts", () => {
	const { rerender, unmount } = renderHook(({ label }) => usePageTitle(label), {
		initialProps: { label: "Booking" as string | null },
	});
	expect(useUnreadTitleCount.getState().label).toBe("Booking");

	rerender({ label: "Booking #42" });
	expect(useUnreadTitleCount.getState().label).toBe("Booking #42");

	unmount();
	expect(useUnreadTitleCount.getState().label).toBeNull();
});

test("the top bar's count reaches the title, and leaving the portal clears it", () => {
	const { rerender, unmount } = renderHook(({ count }) => useUnreadInTitle(count), { initialProps: { count: 3 } });
	expect(useUnreadTitleCount.getState().unread).toBe(3);

	rerender({ count: 5 });
	expect(useUnreadTitleCount.getState().unread).toBe(5);

	unmount();
	expect(useUnreadTitleCount.getState().unread).toBe(0);
});
