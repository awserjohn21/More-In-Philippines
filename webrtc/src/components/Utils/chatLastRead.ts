import { convertToHex } from "./NostrUtilsGlobal";
import { getCachedPeerActivity, countUnreadSince, type CachedPeerActivity } from "./chatCache";

/**
 * Per-account, per-device "have I seen this conversation" marker, keyed by peer npub.
 *
 * There is no server-side concept of "read" that's meaningful for the MLS transport --
 * `chat_messages` never gets a row at all for an MLS conversation, so its `read_at`/
 * `unread_count` are silent for these conversations (same root cause as chatCache.ts's
 * stale-preview/stale-date bug). This is the newest message timestamp this device has shown
 * the user for a given peer, used with `getCachedPeerActivity`/`countUnreadSince` to derive a
 * real unread count for MLS/Nostr conversations instead of the server's always-zero one.
 *
 * `localStorage`, not IndexedDB: a small JSON object (peerNpub -> ISO timestamp) per account,
 * not bulk data -- same reasoning, and the same `key::npub` naming, as `attachmentSaveLog.ts`.
 * Never throws: a private-mode/quota failure just means this device falls back to the server's
 * `unread_count` (0 for MLS, correct for WebSocket) -- the same degraded behavior chatCache.ts's
 * own failures already produce.
 */

function storageKey(npub: string): string {
	return `chat_last_read::${npub}`;
}

function readMap(npub: string): Record<string, string> {
	try {
		const raw = localStorage.getItem(storageKey(npub));
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const out: Record<string, string> = {};
		for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
			if (typeof v === "string") out[k] = v;
		}
		return out;
	} catch {
		return {};
	}
}

export function getLastReadByPeer(npub: string): Map<string, string> {
	return new Map(Object.entries(readMap(npub)));
}

/** Advances (never rewinds) the last-read marker for one peer. */
export function markPeerReadAt(npub: string, peerNpub: string, atIso: string): void {
	if (!npub || !peerNpub || !atIso) return;
	try {
		const map = readMap(npub);
		const existing = map[peerNpub];
		if (existing && new Date(existing).getTime() >= new Date(atIso).getTime()) return;
		map[peerNpub] = atIso;
		localStorage.setItem(storageKey(npub), JSON.stringify(map));
	} catch {
		// Best-effort -- see module doc.
	}
}

export function clearLastReadCache(npub: string): void {
	if (!npub) return;
	try {
		localStorage.removeItem(storageKey(npub));
	} catch {
		// Best-effort.
	}
}

/**
 * Pure combinator over an already-fetched `getCachedPeerActivity` result, for callers (the
 * sidebars) that also need `activity` for the preview merge, so they only scan the cache once.
 */
export function unreadCountsFromActivity(
	activity: Map<string, CachedPeerActivity>,
	lastReadByPeer: Map<string, string>,
	conversations: { peerNpub: string; peerUserId: number }[],
): Map<string, number> {
	const counts = new Map<string, number>();
	for (const c of conversations) {
		const peerActivity = activity.get(c.peerNpub);
		if (!peerActivity) continue;
		const peerIdentifiers = [c.peerUserId, convertToHex(c.peerNpub)].filter(
			(v): v is string | number => v !== null,
		);
		counts.set(
			c.peerNpub,
			countUnreadSince(peerActivity.messages, peerIdentifiers, lastReadByPeer.get(c.peerNpub) ?? null),
		);
	}
	return counts;
}

/**
 * Convenience async wrapper for callers (`useUnreadMessages`) that don't need `activity` for
 * anything else -- does its own single scan.
 */
export async function computeCacheUnreadCounts(
	npub: string,
	conversations: { peerNpub: string; peerUserId: number }[],
): Promise<Map<string, number>> {
	const activity = await getCachedPeerActivity(npub);
	if (activity.size === 0) return new Map();
	return unreadCountsFromActivity(activity, getLastReadByPeer(npub), conversations);
}
