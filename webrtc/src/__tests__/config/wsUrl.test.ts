import { toWebSocketBaseUrl } from "../../config/wsUrl";

describe("toWebSocketBaseUrl", () => {
	it("maps http to ws and https to wss", () => {
		expect(toWebSocketBaseUrl("http://localhost:6969", "X", false)).toBe("ws://localhost:6969");
		expect(toWebSocketBaseUrl("https://localhost:1234", "X", false)).toBe("wss://localhost:1234");
	});

	it("keeps the path, so one-origin deploys reach the right service", () => {
		expect(toWebSocketBaseUrl("https://moreinlaw.net/backend", "X", true)).toBe(
			"wss://moreinlaw.net/backend",
		);
		expect(toWebSocketBaseUrl("https://moreinlaw.net/yjs/", "X", true)).toBe("wss://moreinlaw.net/yjs");
	});

	it("drops the query and hash and trims trailing slashes", () => {
		expect(toWebSocketBaseUrl("https://d.example/backend/?a=1#frag", "X", true)).toBe(
			"wss://d.example/backend",
		);
		expect(toWebSocketBaseUrl("https://d.example/", "X", true)).toBe("wss://d.example");
	});

	it("still refuses a plaintext socket from an https page", () => {
		expect(() => toWebSocketBaseUrl("ws://d.example/yjs", "VITE_WS_URL_QUILL", true)).toThrow(
			/VITE_WS_URL_QUILL resolves to an insecure ws:\/\/ URL/,
		);
		expect(toWebSocketBaseUrl("ws://localhost:1234", "X", false)).toBe("ws://localhost:1234");
	});
});
