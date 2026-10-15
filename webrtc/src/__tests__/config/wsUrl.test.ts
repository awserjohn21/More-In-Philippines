import { resolveAgainstPage, toWebSocketBaseUrl } from "../../config/wsUrl";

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

describe("resolveAgainstPage", () => {
	it("resolves a path-only value against the page, so one image fits every domain", () => {
		expect(resolveAgainstPage("/backend", "https://moreinlaw.net")).toBe("https://moreinlaw.net/backend");
		expect(resolveAgainstPage("/peerjs", "https://203-0-113-10.sslip.io")).toBe(
			"https://203-0-113-10.sslip.io/peerjs",
		);
	});

	it("passes absolute URLs through untouched (local dev)", () => {
		expect(resolveAgainstPage("https://localhost:6969", "https://other.example")).toBe("https://localhost:6969");
		expect(resolveAgainstPage("ws://localhost:9000/peerjs", "https://other.example")).toBe(
			"ws://localhost:9000/peerjs",
		);
	});

	it("feeds toWebSocketBaseUrl an absolute URL it can parse", () => {
		const yjs = resolveAgainstPage("/yjs", "https://moreinlaw.net");
		expect(toWebSocketBaseUrl(yjs, "VITE_WS_URL_QUILL", true)).toBe("wss://moreinlaw.net/yjs");
	});

	it("fails loud when a relative value has no page to resolve against", () => {
		expect(() => resolveAgainstPage("/backend", "")).toThrow(/relative URL/);
	});
});
