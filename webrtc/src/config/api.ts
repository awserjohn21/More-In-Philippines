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
 * Deliberately no TURN entry — see PEER_CONFIG below.
 *
 * The default spans two operators and two ports on purpose. With no relay tier, a reflexive
 * candidate is the *only* thing standing between a cross-network pair and outright failure, so
 * a single operator's outage — or one network blocking one host — would take the entire STUN
 * tier down for everyone. Port diversity matters for the same reason: 3478 is the registered
 * STUN port and the likelier of the two to survive a restrictive corporate egress filter, while
 * Google's servers answer on 19302.
 *
 * Privacy note, since this is a legal platform: a STUN server learns the client's public IP and
 * nothing else — no media, no signaling, no call content ever traverses it. That was already
 * true of the Google-only default; adding operators widens who can observe that one fact, which
 * is the trade being made for not having the whole tier depend on one provider. Set
 * VITE_STUN_URLS to pin this to a self-hosted STUN server if that trade isn't acceptable.
 */
const STUN_URLS = readEnv(
	import.meta.env.VITE_STUN_URLS,
	[
		"stun:stun.l.google.com:19302",
		"stun:stun1.l.google.com:19302",
		"stun:stun.cloudflare.com:3478",
		"stun:global.stun.twilio.com:3478",
	].join(","),
)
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
		// Start gathering as soon as the RTCPeerConnection exists rather than waiting for
		// setLocalDescription. Kept at 1 deliberately: the room is a mesh, so this cost is paid
		// once per peer connection, and a larger pool would re-create exactly the simultaneous
		// STUN burst that staggering the dial fan-out (VideoConference.tsx) exists to avoid.
		// Modest by nature — peerjs creates the connection and the offer back to back, so the
		// head start is small — but free, and it compounds against the redial backoff whenever
		// a gather is slow.
		iceCandidatePoolSize: 1,
	},
};
/** Paywall / Lightning server URL (from VITE_PAYWALL_SERVER_URL). */
export const PAYWALL_SERVER_URL = trimTrailingSlash(
	readEnv(import.meta.env.VITE_PAYWALL_SERVER_URL, "http://localhost:8084"),
);