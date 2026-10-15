// The shared hook behind the one-chat-tab rule. Opening a conversation or joining a call asks to
// move chat to this tab, once per thing opened, so two tabs never pull chat back and forth.
jest.mock("../../components/Chat/chatTabLock", () => ({
	ensureChatOwnership: jest.fn(async () => "owner"),
}));

import { act, renderHook } from "@testing-library/react";
import { useChatOwnerGate } from "../../components/Chat/useChatOwnerGate";
import { useChatOwnership } from "../../components/Chat/chatOwnership";
import { ensureChatOwnership } from "../../components/Chat/chatTabLock";

beforeEach(() => {
	jest.clearAllMocks();
	useChatOwnership.setState({ status: "off" });
});

test("opening something asks to move chat here, once, even after another tab takes it back", () => {
	useChatOwnership.setState({ status: "elsewhere" });
	const { rerender } = renderHook(({ key }) => useChatOwnerGate("npubMe", key), { initialProps: { key: "dm:saul" } });
	rerender({ key: "dm:saul" });
	act(() => useChatOwnership.setState({ status: "owner" }));
	act(() => useChatOwnership.setState({ status: "elsewhere" }));

	expect(ensureChatOwnership).toHaveBeenCalledTimes(1);
	expect(ensureChatOwnership).toHaveBeenCalledWith("npubMe", { takeOver: true });
});

test("opening something else asks again", () => {
	const { rerender } = renderHook(({ key }) => useChatOwnerGate("npubMe", key), { initialProps: { key: "dm:saul" } });
	rerender({ key: "room:abc:1" });
	expect(ensureChatOwnership).toHaveBeenCalledTimes(2);
});

test("with nothing opened it only claims chat if no tab has it", () => {
	renderHook(() => useChatOwnerGate("npubMe", null));
	expect(ensureChatOwnership).toHaveBeenCalledWith("npubMe", { takeOver: false });
});

test("without an account it does nothing", () => {
	renderHook(() => useChatOwnerGate(null, "dm:saul"));
	expect(ensureChatOwnership).not.toHaveBeenCalled();
});

test("it reports where chat is", () => {
	const { result } = renderHook(() => useChatOwnerGate("npubMe", null));
	act(() => useChatOwnership.setState({ status: "elsewhere" }));
	expect(result.current).toBe("elsewhere");
});
