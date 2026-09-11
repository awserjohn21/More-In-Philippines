const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

const readEnv = (value: string | undefined, fallback: string) => {
	const normalized = value?.trim();
	return normalized ? normalized : fallback;
};

/**
 * True when the app itself is served over TLS. Everything the room carries — documents,
 * chat, the access token in the socket query string — is privileged, so a plaintext
 * WebSocket from a secure page is a misconfiguration, not a preference.
 */
const pageIsSecure =
	typeof window !== "undefined" && window.location?.protocol === "https:";

const toWebSocketBaseUrl = (rawUrl: string, envVarName: string) => {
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

	parsedUrl.pathname = "";
	parsedUrl.search = "";
	parsedUrl.hash = "";

	return trimTrailingSlash(parsedUrl.toString());
};

const getDefaultPeerPath = (pathname: string) => {
	if (!pathname || pathname === "/") {
		return "/peerjs";
	}

	return pathname.startsWith("/") ? pathname : `/${pathname}`;
};

/** API base URL (from VITE_API_URL). */
export const API_URL = trimTrailingSlash(readEnv(import.meta.env.VITE_API_URL, "http://localhost:6969"));
/** WebSocket URL for Yjs collaborative editor (from VITE_WS_URL_QUILL). */
export const WS_URL_YJS = toWebSocketBaseUrl(
	readEnv(import.meta.env.VITE_WS_URL_QUILL, "ws://localhost:1234"),
	"VITE_WS_URL_QUILL",
);
/** WebSocket base URL for room presence. Defaults to the API origin when unset. */
export const PRESENCE_WS_URL = toWebSocketBaseUrl(
	readEnv(import.meta.env.VITE_WS_URL_PRESENCE, API_URL),
	"VITE_WS_URL_PRESENCE",
);
/** WebSocket base URL for the encrypted 1:1 chat. Shares the Rust backend origin. */
export const CHAT_WS_URL = PRESENCE_WS_URL;
/**
 * Base URL for the Blossom endpoints chat attachments upload to (from VITE_CHAT_BLOSSOM_URL).
 * Defaults to the API origin — the Blossom routes (`/media/upload`, `/media/{sha256}`, ...) are
 * mounted on the same Actix backend, not a separate service (AD-101 M5). Deliberately NOT the
 * user-editable Blossom server list (`getServers()`/`Servers.tsx`) — chat attachments are
 * privileged client documents and must not be silently routable to a third-party host.
 */
export const CHAT_BLOSSOM_URL = trimTrailingSlash(readEnv(import.meta.env.VITE_CHAT_BLOSSOM_URL, API_URL));
/**
 * Chat transport (from VITE_CHAT_TRANSPORT):
 *  - "nostr" — NIP-17 gift-wrapped DMs (T5).
 *  - "mls"   — Marmot/MLS over WebAssembly (AD-65).
 *  - anything else (incl. unset) — the WebSocket+Postgres transport (default).
 * "nostr" and "mls" both require an nsec-based login (no NIP-07 signer).
 */
export const CHAT_TRANSPORT: "websocket" | "nostr" | "mls" = ((): "websocket" | "nostr" | "mls" => {
	const value = readEnv(import.meta.env.VITE_CHAT_TRANSPORT, "websocket");
	return value === "nostr" || value === "mls" ? value : "websocket";
})();
/**
 * Video-room chat transport (from VITE_ROOM_CHAT_TRANSPORT), independent of
 * CHAT_TRANSPORT above (which governs the unrelated 1:1 client↔lawyer DM
 * feature, not room chat):
 *  - "mls"  — pairwise Marmot/MLS lines fanned out per room participant.
 *  - anything else (incl. unset) — the existing Yjs shared-array transport (default).
 * Kept separate so room chat's cutover can be staged independently of the DM feature's.
 */
export const ROOM_CHAT_TRANSPORT: "yjs" | "mls" = ((): "yjs" | "mls" => {
	const value = readEnv(import.meta.env.VITE_ROOM_CHAT_TRANSPORT, "yjs");
	return value === "mls" ? "mls" : "yjs";
})();

const parsedPeerUrl = new URL(readEnv(import.meta.env.VITE_WS_URL_PEER, "ws://localhost:9000/peerjs"));

/**
 * STUN-only ICE server list (from VITE_STUN_URLS, comma-separated `stun:host:port` entries).
 * Deliberately no TURN entry — see PEER_CONFIG below. Defaults to Google's public STUN pair.
 */
const STUN_URLS = readEnv(import.meta.env.VITE_STUN_URLS, "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302")
	.split(",")
	.map((url) => url.trim())
	.filter(Boolean);

/**
 * PeerJS connection settings derived from VITE_WS_URL_PEER.
 *
 * `config.iceServers` pins the underlying RTCPeerConnection to STUN only. Passing this
 * overrides PeerJS's built-in defaults entirely (Google STUN + its free shared
 * turn:eu-0/us-0.turn.peerjs.com) rather than adding to them — so there is no TURN fallback.
 * A peer pair that can't find a direct/STUN-reflexive path (symmetric NAT, restrictive
 * firewall) will fail to connect instead of relaying, which is the accepted tradeoff of
 * going STUN-only. See videoStats.ts's candidateType discussion for how this shows up in
 * the per-call telemetry.
 */
export const PEER_CONFIG = {
	host: parsedPeerUrl.hostname,
	port:
		parsedPeerUrl.port !== ""
			? Number(parsedPeerUrl.port)
			: parsedPeerUrl.protocol === "https:" || parsedPeerUrl.protocol === "wss:"
				? 443
				: 80,
	path: getDefaultPeerPath(parsedPeerUrl.pathname),
	secure: parsedPeerUrl.protocol === "https:" || parsedPeerUrl.protocol === "wss:",
	config: {
		iceServers: STUN_URLS.map((url) => ({ urls: url })),
	},
};
/** Paywall / Lightning server URL (from VITE_PAYWALL_SERVER_URL). */
export const PAYWALL_SERVER_URL = trimTrailingSlash(
	readEnv(import.meta.env.VITE_PAYWALL_SERVER_URL, "http://localhost:8084"),
);