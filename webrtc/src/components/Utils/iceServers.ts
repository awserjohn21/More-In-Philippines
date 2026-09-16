/**
 * Runtime ICE configuration for the video room: the STUN baseline, plus a TURN relay entry when
 * the backend has one to give.
 *
 * # Why this can't live in config/api.ts
 *
 * Everything in `config/api.ts` is a build-time constant read from `import.meta.env`. TURN
 * credentials can't be: they're time-limited, minted per user by the backend, and a `VITE_` copy
 * would be compiled into the bundle every visitor downloads — which is to say, published. So the
 * relay entry is fetched at runtime and cached here.
 *
 * # The stable-holder contract (important, and load-bearing)
 *
 * `getIceConfig()` returns the *same object* every time, and credential rotation mutates its
 * `iceServers` in place rather than replacing the object. That is deliberate: peerjs builds every
 * RTCPeerConnection from `provider.options.config` at construction time (`Negotiator`,
 * `peerjs/dist/bundler.mjs:751`) and the `Peer` constructor's options merge is a *shallow* spread,
 * so it keeps the very object we passed. Mutating in place therefore reaches every connection made
 * from then on — including a participant joining an hours-long call — with no Peer rebuild, no
 * renegotiation and no dropped media.
 *
 * Connections that already gathered are untouched, which is correct: ICE credentials are consulted
 * only while gathering.
 *
 * If a future peerjs deep-clones `config`, in-place rotation silently stops reaching an open Peer.
 * Nothing breaks loudly — the rebuild path re-reads `getIceConfig()` and still works, and STUN is
 * unaffected — so if long calls start failing to add new participants, check that first.
 *
 * # Credentials must never be logged
 *
 * `logRedaction.redact()` does *not* catch these. It matches `Bearer`, `nsec1`, JWTs, base64 data
 * URLs, and JSON keys named `password|secret|token|private_key`. A coturn credential is a bare
 * ~28-char base64 HMAC under the key `credential`, which matches none of those — and a bare base64
 * blob can't be pattern-matched without false positives, so adding a rule isn't the answer. The
 * defence is that callers log only what `describeIceServers()` returns. The diagnostics export
 * goes into support tickets; treat it as public.
 */

import axios from "axios";
import api from "./apiClient";
import { PEER_CONFIG, STUN_ICE_SERVERS } from "../../config/api";

interface TurnCredentialResponse {
	uris?: string[];
	username?: string;
	credential?: string;
	ttl?: number;
}

/** Why the last attempt produced what it did — recorded into diagnostics by the caller. */
export type IceProvisionOutcome =
	| { source: "turn"; turnUriCount: number; ttlSeconds: number }
	| {
			source: "stun-only";
			reason: "not-configured" | "unauthenticated" | "http-error" | "timeout" | "malformed" | "network";
			status?: number;
	  };

/**
 * Treat a credential as stale this long before it actually expires. Generous on purpose: being
 * early costs one extra request an hour, while being late costs a relay allocation refused
 * mid-call, which surfaces as a participant who can't connect for no visible reason.
 */
const EXPIRY_SKEW_MS = 5 * 60_000;

/** Ceiling on the request itself, independent of the caller's own budget. */
const REQUEST_TIMEOUT_MS = 8_000;

/**
 * The object handed to `new Peer(..., { config })`, created once and never replaced.
 * See the stable-holder contract above.
 */
const liveConfig: RTCConfiguration = {
	iceServers: [...STUN_ICE_SERVERS],
	iceCandidatePoolSize: PEER_CONFIG.config.iceCandidatePoolSize,
};

let expiresAt = 0;
let lastOutcome: IceProvisionOutcome = { source: "stun-only", reason: "not-configured" };
let inFlight: Promise<IceProvisionOutcome> | null = null;

/** The live config object. Stable identity — do not copy it before passing it to peerjs. */
export function getIceConfig(): RTCConfiguration {
	return liveConfig;
}

export function getIceServers(): RTCIceServer[] {
	return liveConfig.iceServers ?? [];
}

/** True while a relay credential is cached and not yet within the refresh skew. */
export function isTurnProvisioned(): boolean {
	return Date.now() < expiresAt;
}

/**
 * URLs only, flattened — safe to log and safe to put in the diagnostics export.
 * Never serialize an `RTCIceServer` directly; that carries the credential.
 */
export function describeIceServers(servers: RTCIceServer[] = getIceServers()): string[] {
	return servers.flatMap((s) => (typeof s.urls === "string" ? [s.urls] : s.urls));
}

/**
 * Fetch (or reuse) relay credentials.
 *
 * **Never rejects.** The caller's only fallback is "carry on with STUN", so a rejection could do
 * nothing but break a call that would otherwise have worked.
 *
 * `budgetMs` bounds how long the *caller* waits, not how long the request runs: on timeout this
 * resolves `stun-only` while the request stays in flight to warm the cache for the next Peer. A
 * slow backend must never hold up joining a call.
 */
export function primeIceServers(
	opts: { force?: boolean; budgetMs?: number } = {},
): Promise<IceProvisionOutcome> {
	const { force = false, budgetMs } = opts;

	if (!force && isTurnProvisioned()) return Promise.resolve(lastOutcome);

	// Share one request across concurrent callers — the room's mount, the rebuild path and the
	// refresh timer can easily coincide, and there is nothing to gain from racing them.
	if (!inFlight) {
		inFlight = fetchOnce().finally(() => {
			inFlight = null;
		});
	}
	const pending = inFlight;
	if (budgetMs === undefined) return pending;

	let timer = 0;
	return Promise.race([
		pending.finally(() => window.clearTimeout(timer)),
		new Promise<IceProvisionOutcome>((resolve) => {
			timer = window.setTimeout(() => resolve({ source: "stun-only", reason: "timeout" }), budgetMs);
		}),
	]);
}

async function fetchOnce(): Promise<IceProvisionOutcome> {
	try {
		const { data } = await api.get<TurnCredentialResponse>("/api/turn_credentials", {
			timeout: REQUEST_TIMEOUT_MS,
		});
		const { uris, username, credential, ttl } = data ?? {};

		// An empty list is the backend saying "no relay configured here", which is a normal state
		// for dev and CI — not a failure, and not worth a warning at the call site.
		if (!Array.isArray(uris) || uris.length === 0) {
			return settleStunOnly({ source: "stun-only", reason: "not-configured" });
		}
		if (!username || !credential || typeof ttl !== "number" || !Number.isFinite(ttl)) {
			return settleStunOnly({ source: "stun-only", reason: "malformed" });
		}

		// One entry carrying every URI and one credential pair — the TURN REST API shape, and what
		// the spec expects. The browser tries each URI against the same credential.
		liveConfig.iceServers = [...STUN_ICE_SERVERS, { urls: uris, username, credential }];
		expiresAt = Date.now() + Math.max(0, ttl * 1000 - EXPIRY_SKEW_MS);
		lastOutcome = { source: "turn", turnUriCount: uris.length, ttlSeconds: ttl };
		return lastOutcome;
	} catch (err) {
		const status = axios.isAxiosError(err) ? err.response?.status : undefined;
		const timedOut = axios.isAxiosError(err) && err.code === "ECONNABORTED";
		return settleStunOnly({
			source: "stun-only",
			reason: timedOut
				? "timeout"
				: status === 401 || status === 403
					? "unauthenticated"
					: status !== undefined
						? "http-error"
						: "network",
			status,
		});
	}
}

/**
 * Record a STUN-only outcome, dropping the relay entry **only if it has actually expired**.
 *
 * A failed *refresh* must not downgrade a working relay tier: the credential we hold may still
 * have minutes of life left (the skew exists precisely so refreshes happen early), and discarding
 * it because one request failed would turn a transient blip into a lost relay for the rest of the
 * call.
 */
function settleStunOnly(outcome: IceProvisionOutcome): IceProvisionOutcome {
	if (!isTurnProvisioned()) {
		liveConfig.iceServers = [...STUN_ICE_SERVERS];
		expiresAt = 0;
		lastOutcome = outcome;
	}
	return outcome;
}

/**
 * Drop all cached relay state. For tests (the cache is module-level, and Jest's `clearMocks`
 * doesn't touch it) and for logout, where the next user must not inherit the previous one's
 * credential.
 */
export function resetIceServers(): void {
	liveConfig.iceServers = [...STUN_ICE_SERVERS];
	expiresAt = 0;
	lastOutcome = { source: "stun-only", reason: "not-configured" };
	inFlight = null;
}
