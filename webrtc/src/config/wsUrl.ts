// URL helpers for config/api.ts, kept in their own module so Jest can test them: api.ts reads
// Vite's import.meta.env and is swapped wholesale for src/test/apiConfigMock.ts under Jest
// (see jest.config.cjs).

export const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

/**
 * Resolves a configured URL against the page that loaded the app.
 *
 * A deployed build is given paths only (`VITE_API_URL=/backend`, `/yjs`, `/peerjs` — see the
 * Caddyfile), so the same web image runs unchanged on the test server and on production: the
 * browser supplies the domain. An absolute URL (every local dev value) passes through untouched.
 * Callers always get an absolute URL back, so nothing downstream has to know which kind it was.
 */
export const resolveAgainstPage = (
	raw: string,
	pageOrigin: string | undefined = typeof window !== "undefined" ? window.location?.origin : undefined,
) => {
	if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
	if (!pageOrigin) {
		throw new Error(`[config] "${raw}" is a relative URL, but there is no page to resolve it against.`);
	}
	return new URL(raw, pageOrigin).toString();
};

/**
 * True when the app itself is served over TLS. Everything the room carries — documents,
 * chat, the access token in the socket query string — is privileged, so a plaintext
 * WebSocket from a secure page is a misconfiguration, not a preference.
 */
const defaultPageIsSecure = () =>
	typeof window !== "undefined" && window.location?.protocol === "https:";

/**
 * Turns an http(s) or ws(s) URL into a WebSocket base URL that callers append to
 * (`${base}/ws/${room}`, `${base}/${room}`).
 *
 * The path is KEPT. A deployed build serves every service from one origin by path
 * (`https://D/backend`, `https://D/yjs` — see the Caddyfile), so dropping it would send the
 * presence, chat and Yjs sockets to the site root instead. Local dev URLs carry no path, so
 * for them this is unchanged. Query and hash are still dropped, and trailing slashes trimmed.
 */
export const toWebSocketBaseUrl = (
	rawUrl: string,
	envVarName: string,
	pageIsSecure: boolean = defaultPageIsSecure(),
) => {
	const parsedUrl = new URL(rawUrl);

	if (parsedUrl.protocol === "http:") {
		parsedUrl.protocol = "ws:";
	} else if (parsedUrl.protocol === "https:") {
		parsedUrl.protocol = "wss:";
	}

	// This maps http→ws and https→wss; it does not *upgrade*. An env var that already
	// says `ws://` stays plaintext, and so does the localhost fallback — which is fine in
	// dev over http, and a silent downgrade of every session document in production.
	// Browsers block ws:// from an https:// page anyway, so the alternative to failing
	// here is an opaque "connection failed" with no stated cause. Fail loud instead, per
	// the error-handling contract's startup-misconfiguration rule.
	if (pageIsSecure && parsedUrl.protocol === "ws:") {
		throw new Error(
			`[config] ${envVarName} resolves to an insecure ws:// URL (${parsedUrl.origin}) ` +
				`while the app is served over HTTPS. Set ${envVarName} to an https:// or wss:// ` +
				`origin — session documents and access tokens travel over this socket.`,
		);
	}

	parsedUrl.search = "";
	parsedUrl.hash = "";

	return trimTrailingSlash(parsedUrl.toString());
};
