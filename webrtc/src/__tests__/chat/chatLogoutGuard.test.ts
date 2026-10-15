// Logging out deletes this device's chat history and encryption keys, which encrypted chat can't
// get back, so the user is asked first.
let mockTransport = "mls";
jest.mock("../../config/api", () => ({
	get CHAT_TRANSPORT() {
		return mockTransport;
	},
}));
jest.mock("../../components/Utils/AlertContext", () => ({ showConfirm: jest.fn() }));

import { confirmLogoutClearsChat } from "../../components/Chat/chatLogoutGuard";
import { showConfirm } from "../../components/Utils/AlertContext";

beforeEach(() => {
	mockTransport = "mls";
	(showConfirm as jest.Mock).mockReset();
});

test("with encrypted chat it asks first, and logs out only on yes", async () => {
	(showConfirm as jest.Mock).mockResolvedValue(true);
	await expect(confirmLogoutClearsChat()).resolves.toBe(true);
	expect(showConfirm).toHaveBeenCalledWith(
		"Log out?",
		expect.stringContaining("removes your chat history from this device"),
		"Log out",
		"Cancel",
	);

	(showConfirm as jest.Mock).mockResolvedValue(false);
	await expect(confirmLogoutClearsChat()).resolves.toBe(false);
});

test("without encrypted chat there is nothing to lose, so it doesn't ask", async () => {
	mockTransport = "websocket";
	await expect(confirmLogoutClearsChat()).resolves.toBe(true);
	expect(showConfirm).not.toHaveBeenCalled();
});
