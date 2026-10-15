// The browser tab's title: the instance's name, with the unread count in front while there are
// unread messages.
jest.mock("../../components/Utils/apiClient", () => ({
	__esModule: true,
	default: { get: jest.fn(() => new Promise(() => {})) },
}));

import { act, render } from "@testing-library/react";
import RootThemeProvider from "../../components/Routes/RootThemeProvider";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";
import { useUnreadTitleCount } from "../../components/Chat/unreadTitle";

afterEach(() => {
	useUnreadTitleCount.setState({ unread: 0 });
	useBrandingState.setState({ branding: EMPTY_BRANDING, loaded: false });
});

test("shows the unread count in front of the name, and drops it at zero", () => {
	render(<RootThemeProvider>{null}</RootThemeProvider>);
	expect(document.title).toBe("MoreInLaw");

	act(() => useUnreadTitleCount.setState({ unread: 2 }));
	expect(document.title).toBe("(2) MoreInLaw");

	act(() => useUnreadTitleCount.setState({ unread: 0 }));
	expect(document.title).toBe("MoreInLaw");
});

test("keeps the count when a Host's name loads", () => {
	render(<RootThemeProvider>{null}</RootThemeProvider>);
	act(() => useUnreadTitleCount.setState({ unread: 3 }));
	act(() => useBrandingState.getState().set({ ...EMPTY_BRANDING, product_name: "Cruz Law" }));
	expect(document.title).toBe("(3) Cruz Law");
});
