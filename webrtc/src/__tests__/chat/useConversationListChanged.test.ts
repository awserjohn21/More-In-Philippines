// The Messages pages' conversation list lagged up to its 15s poll behind a background message,
// while the pop-up and the top-bar badge updated at once. This notice lets the pages reload the
// list immediately.
import { renderHook, act } from "@testing-library/react";
import {
	notifyConversationListChanged,
	triggerUnreadRefresh,
	useConversationListChanged,
} from "../../hooks/useUnreadMessages";

jest.mock("../../components/Utils/apiClient", () => ({
	__esModule: true,
	default: { get: jest.fn() },
	extractApiErrorCode: jest.fn(() => undefined),
}));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("a burst of notices reloads the list once", () => {
	const onChange = jest.fn();
	renderHook(() => useConversationListChanged(onChange));

	act(() => {
		notifyConversationListChanged();
		notifyConversationListChanged();
		notifyConversationListChanged();
	});
	expect(onChange).not.toHaveBeenCalled();

	act(() => jest.advanceTimersByTime(300));
	expect(onChange).toHaveBeenCalledTimes(1);
});

test("nothing fires after the page is gone", () => {
	const onChange = jest.fn();
	const { unmount } = renderHook(() => useConversationListChanged(onChange));

	act(() => notifyConversationListChanged());
	unmount();
	act(() => jest.advanceTimersByTime(300));

	expect(onChange).not.toHaveBeenCalled();
});

test("the badge's own refresh doesn't reload the list, since the pages fire that one themselves", () => {
	const onChange = jest.fn();
	renderHook(() => useConversationListChanged(onChange));

	act(() => triggerUnreadRefresh());
	act(() => jest.advanceTimersByTime(300));

	expect(onChange).not.toHaveBeenCalled();
});
