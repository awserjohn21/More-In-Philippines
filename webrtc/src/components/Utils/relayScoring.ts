import type { SimplePool } from "nostr-tools";

/**
 * Relay latency scoring for the Nostr chat transport (T4). `nostr-tools`
 * doesn't measure round-trip time anywhere (its ping-pong health-check only
 * returns a boolean liveness result), so this times a cheap probe query
 * itself. Scores are cached with a short TTL and refreshed lazily on next
 * use — no background poller — since there's no value in spending probe
 * traffic on relays nobody's currently talking to.
 */

const PROBE_TIMEOUT_MS = 2_000;
const SCORE_TTL_MS = 60_000;
const DEFAULT_MAX_RELAYS = 3;
const DEFAULT_MIN_REACHABLE = 2;

interface CachedScore {
	latencyMs: number;
	measuredAt: number;
}

const scoreCache = new Map<string, CachedScore>();

/**
 * Times a bare "give me anything" query against a single relay. Both a real
 * event and a clean `null` (relay responded, just had nothing) count as
 * "reachable" — only a timeout or thrown error means unreachable
 * (`Infinity`), since the point is purely round-trip timing, not content.
 *
 * The `ensureRelay` probe is what makes a genuinely unreachable relay (e.g. a
 * dead LAN relay) score `Infinity`: `pool.get` alone resolves `null` on a
 * connection failure rather than throwing, so a dead relay would otherwise
 * score a finite ~3s and read as "reachable", letting `rankRelays` select it.
 * `ensureRelay` throws on connect failure/timeout, correctly excluding it.
 */
export async function measureRelayLatency(pool: SimplePool, url: string): Promise<number> {
	const start = Date.now();
	try {
		await pool.ensureRelay(url, { connectionTimeout: PROBE_TIMEOUT_MS });
		await pool.get([url], { limit: 1 }, { maxWait: PROBE_TIMEOUT_MS });
		return Date.now() - start;
	} catch {
		return Infinity;
	}
}

async function getScore(pool: SimplePool, url: string): Promise<number> {
	const cached = scoreCache.get(url);
	if (cached && Date.now() - cached.measuredAt < SCORE_TTL_MS) {
		return cached.latencyMs;
	}
	const latencyMs = await measureRelayLatency(pool, url);
	scoreCache.set(url, { latencyMs, measuredAt: Date.now() });
	return latencyMs;
}

export interface RelayHealthResult {
	reachable: string[];
	unreachable: string[];
}

/**
 * Probes every url in `urls` in parallel via {@link measureRelayLatency} and
 * splits them into reachable/unreachable. Purely a report — callers decide
 * what (if anything) to do with the split; this never re-orders or drops
 * urls the way {@link rankRelays} does, since some callers (e.g. a fixed
 * relay list every participant must share) need the exact same list back
 * regardless of health.
 */
export async function checkRelayHealth(pool: SimplePool, urls: string[]): Promise<RelayHealthResult> {
	const results = await Promise.all(
		urls.map(async (url) => ({ url, latencyMs: await getScore(pool, url) })),
	);
	return {
		reachable: results.filter((r) => r.latencyMs !== Infinity).map((r) => r.url),
		unreachable: results.filter((r) => r.latencyMs === Infinity).map((r) => r.url),
	};
}

/**
 * Picks the `maxCount` fastest reachable relays out of `urls`, falling back
 * to the full original list if fewer than `minReachable` turn out
 * reachable — never shrinks to zero relays just because probes were
 * briefly slow. Scores are measured in parallel and cache-aware.
 */
export async function rankRelays(
	pool: SimplePool,
	urls: string[],
	maxCount: number = DEFAULT_MAX_RELAYS,
	minReachable: number = DEFAULT_MIN_REACHABLE,
): Promise<string[]> {
	if (urls.length === 0) {
		return urls;
	}

	const scored = await Promise.all(urls.map(async (url) => ({ url, latencyMs: await getScore(pool, url) })));
	const reachable = scored.filter((s) => s.latencyMs !== Infinity).sort((a, b) => a.latencyMs - b.latencyMs);

	if (reachable.length < minReachable) {
		return urls;
	}
	return reachable.slice(0, maxCount).map((s) => s.url);
}
