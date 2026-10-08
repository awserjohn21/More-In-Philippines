const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

/**
 * A `VITE_*` value, or the local-development fallback.
 *
 * Says so loudly when it falls back. These are baked in at build time, so a production bundle
 * built without them silently points every request at the *visitor's own machine* — the app
 * loads, and nothing works, with nothing anywhere saying why. `console.error` rather than a
 * throw: a white screen is a worse outcome than a broken one, and this reaches
 * `clientLogBuffer`'s ring buffer, so it rides along on the next support ticket.
 *
 * Silent on localhost, where the fallback IS the intended value and the warning would be noise.
 */
const readEnv = (value: string | undefined, fallback: string, name?: string) => {
	const normalized = value?.trim();
	if (normalized) return normalized;

	const onLocalhost =
		typeof window === "undefined" ||
		["localhost", "127.0.0.1", "::1", ""].includes(window.location.hostname);
	// Only the variables passed a `name` are ones a deployment MUST set; their fallback really
	// is a localhost URL and really does point at the visitor's own machine. The unnamed callers
	// -- transport modes, feature flags, the STUN list -- have fallbacks that ARE the intended
	// production values, so warning about them was pure noise, and claiming a value of `false`
	// or `mls` "points at this browser's own machine" was simply false. It sent at least one
	// person hunting a misconfiguration while the actual fault was an unrelated render crash.
	if (!onLocalhost && name) {
		console.error(
			`[config] ${name} was not set at build time — falling back to ${fallback}, which ` +
				`points at this browser's own machine. This build is misconfigured.`,
		);
	}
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
export const API_URL = trimTrailingSlash(readEnv(import.meta.env.VITE_API_URL, "http://localhost:6969", "VITE_API_URL"));
/** WebSocket URL for Yjs collaborative editor (from VITE_WS_URL_QUILL). */
export const WS_URL_YJS = toWebSocketBaseUrl(
	readEnv(import.meta.env.VITE_WS_URL_QUILL, "ws://localhost:1234", "VITE_WS_URL_QUILL"),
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
 * 1:1 client↔lawyer DM transport (from VITE_CHAT_TRANSPORT):
 *  - "mls" (default, incl. unset or unrecognized) — Marmot/MLS over WebAssembly (AD-65).
 *    Genuinely end-to-end; the platform cannot read these messages.
 *  - "nostr" — NIP-17 gift-wrapped DMs (T5), the earlier E2E design.
 *  - "websocket" — the WebSocket+Postgres transport. Server-held key, so the platform CAN
 *    read it. Must be asked for by name.
 * "nostr" and "mls" currently require an nsec login. That is this implementation, not
 * MLS: the Nostr secret is used only to sign the key package and to wrap/unwrap
 * welcomes, all of which NIP-07 can do. Extension support is scoped, not blocked.
 *
 * An unrecognized value resolves to "mls" rather than falling through to "websocket": a typo
 * in a deploy env must not silently downgrade privileged client communications to a transport
 * the platform can read. Same shape as ROOM_CHAT_TRANSPORT below.
 */
export const CHAT_TRANSPORT: "websocket" | "nostr" | "mls" = ((): "websocket" | "nostr" | "mls" => {
	const value = readEnv(import.meta.env.VITE_CHAT_TRANSPORT, "mls");
	return value === "websocket" || value === "nostr" ? value : "mls";
})();
/**
 * PAYMENT_GATE — paid booking (from VITE_PAYMENTS_ENABLED). Absent means off, matching the
 * paywall's own default, so a build that forgets it offers nothing the server will accept.
 * Copy and call sites live in `Client/Calendar/paymentsGate.ts`.
 */
export const PAYMENTS_ENABLED: boolean = ((): boolean => {
	const value = readEnv(import.meta.env.VITE_PAYMENTS_ENABLED, "false").toLowerCase();
	return value === "true" || value === "1" || value === "yes";
})();
/**
 * Video-room chat transport (from VITE_ROOM_CHAT_TRANSPORT), independent of
 * CHAT_TRANSPORT above (which governs the unrelated 1:1 client↔lawyer DM
 * feature, not room chat):
 *  - "mls" (default, incl. unset) — pairwise Marmot/MLS lines fanned out per room
 *    participant, genuinely end-to-end encrypted. The firm's policy for room chat.
 *  - "yjs" — the legacy Yjs shared-array transport, kept working as an explicit opt-out
 *    only (rollback / staged testing) -- NOT real encryption beyond transport TLS.
 * Kept separate so room chat's cutover can be staged independently of the DM feature's.
 */
export const ROOM_CHAT_TRANSPORT: "yjs" | "mls" = ((): "yjs" | "mls" => {
	const value = readEnv(import.meta.env.VITE_ROOM_CHAT_TRANSPORT, "mls");
	return value === "yjs" ? "yjs" : "mls";
})();

const parsedPeerUrl = new URL(readEnv(import.meta.env.VITE_WS_URL_PEER, "ws://localhost:9000/peerjs"));

/**
 * STUN server list (from VITE_STUN_URLS, comma-separated `stun:host:port` entries).
 *
 * This is the *baseline* tier, always present. TURN, when the backend has a relay configured, is
 * fetched at runtime and appended on top of this — see `components/Utils/iceServers.ts`. It is
 * never substituted for STUN, so a relay that is missing, unreachable or unauthorized degrades to
 * exactly the behaviour this build shipped with rather than breaking a call.
 *
 * The default spans two operators and two ports on purpose. A reflexive candidate is what stands
 * between a cross-network pair and falling back to the relay (or, where no relay is configured,
 * to outright failure), so a single operator's outage — or one network blocking one host — should
 * not take the whole STUN tier down. Port diversity matters for the same reason: 3478 is the
 * registered STUN port and the likelier of the two to survive a restrictive corporate egress
 * filter, while Google's servers answer on 19302.
 *
 * Privacy note, since this is a legal platform: a STUN server learns the client's public IP and
 * nothing else — no media, no signaling, no call content ever traverses it. That was already
 * true of the Google-only default; adding operators widens who can observe that one fact, which
 * is the trade being made for not having the whole tier depend on one provider. Set
 * VITE_STUN_URLS to pin this to a self-hosted STUN server if that trade isn't acceptable —
 * coturn answers STUN binding requests on the same port it serves TURN on, so a deployment
 * running its own relay can point this at it and drop the third-party operators entirely.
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
 * The STUN baseline as `RTCIceServer[]`, ready to hand to an RTCPeerConnection.
 *
 * Typed explicitly rather than left to inference: the inferred `{ urls: string }[]` cannot express
 * the `username`/`credential` fields a TURN entry needs, so `iceServers.ts` could not build on it.
 *
 * Treat this array as immutable. `iceServers.ts` copies it rather than mutating, precisely so that
 * a relay credential can never leak into the static config below — which is logged and exported.
 */
export const STUN_ICE_SERVERS: RTCIceServer[] = STUN_URLS.map((url) => ({ urls: url }));

/**
 * PeerJS connection settings derived from VITE_WS_URL_PEER.
 *
 * **`config` here is the STUN-only baseline, and nothing at runtime mutates it.** The live
 * configuration actually handed to `new Peer(...)` comes from `iceServers.ts`'s `getIceConfig()`,
 * which starts from `STUN_ICE_SERVERS` and appends a TURN entry when the backend provides one.
 *
 * Keeping this object credential-free is deliberate and load-bearing: `VideoConference.tsx` logs
 * the signaling target at startup and records the server list into the diagnostics export that
 * gets attached to support tickets. A relay username/password must never be reachable from here.
 *
 * Note that passing `config` at all overrides PeerJS's built-in defaults entirely (Google STUN
 * plus its free shared `turn:eu-0/us-0.turn.peerjs.com`) rather than extending them — so the
 * relay tier is whatever `iceServers.ts` supplies, and nothing else.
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
		iceServers: STUN_ICE_SERVERS,
		// Start gathering as soon as the RTCPeerConnection exists rather than waiting for
		// setLocalDescription. Kept at 1 deliberately: the room is a mesh, so this cost is paid
		// once per peer connection, and a larger pool would re-create exactly the simultaneous
		// STUN burst that staggering the dial fan-out (VideoConference.tsx) exists to avoid.
		// Modest by nature — peerjs creates the connection and the offer back to back, so the
		// head start is small — but free, and it compounds against the redial backoff whenever
		// a gather is slow.
		//
		// This is no longer free once a TURN entry is present: a pre-gathered pool entry makes a
		// real *allocation* on the relay for every RTCPeerConnection, used or not — up to ~4 per
		// participant, ~20 per full room, counting against coturn's user-quota/total-quota. Kept
		// at 1 for now because the gathering head start matters most on exactly the slow links
		// that need a relay, but watch the relay's allocation count during the field test.
		iceCandidatePoolSize: 1,
	} satisfies RTCConfiguration,
};
/** Paywall / Lightning server URL (from VITE_PAYWALL_SERVER_URL). */
export const PAYWALL_SERVER_URL = trimTrailingSlash(
	readEnv(import.meta.env.VITE_PAYWALL_SERVER_URL, "http://localhost:8084", "VITE_PAYWALL_SERVER_URL"),
);
