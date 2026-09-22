/**
 * Persistent cache of Nostr kind-0 profiles, keyed by hex pubkey.
 *
 * `fetchMetadata` had no cache at all, and eighteen call sites reach for it — the dashboard
 * roster, the lawyer list, booking, consultations, chat, the screening queues. Every mount
 * re-queried the relays for names the app had already resolved seconds earlier, so returning
 * to a page meant watching raw npubs resolve into names all over again.
 *
 * `localStorage`, not `sessionStorage`, because the point is to survive a reload and a new
 * tab. A kind-0 event is public data published to public relays, so there is nothing here to
 * scope to a viewer or clear on logout.
 *
 * Staleness is the real risk. CLAUDE.md records "profile updated but didn't persist" as a
 * recurring class of bug, and a cache with no expiry would turn that from a relay-config
 * problem into a permanent one. Hence a TTL, stale-while-revalidate so a stale entry is never
 * *shown* longer than one render, and `invalidateProfile` for the publish path.
 */
import type { Metadata } from "./NostrUtilsGlobal";

const STORAGE_KEY = "nostrProfileCache";
/** Past this a cached profile is refetched. Long enough to span a working session. */
const TTL_MS = 24 * 60 * 60 * 1000;
/** localStorage is a ~5MB budget shared with everything else; profiles are small but a
 *  long-lived install would otherwise accumulate every npub it has ever rendered. */
const MAX_ENTRIES = 400;

interface CacheEntry {
  meta: Metadata;
  fetchedAt: number;
}

type CacheShape = Record<string, CacheEntry>;

function readAll(): CacheShape {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CacheShape) : {};
  } catch {
    // Unavailable (private window), full, or corrupt — the cache is a pure optimisation.
    return {};
  }
}

function writeAll(cache: CacheShape): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Quota exceeded or unavailable. Dropping the write is correct: the next read simply
    // misses and refetches.
  }
}

/** Cached profile for `pubkey`, plus whether it is past its TTL. */
export function readProfile(pubkey: string): { meta: Metadata; stale: boolean } | null {
  const entry = readAll()[pubkey];
  if (!entry) return null;
  return { meta: entry.meta, stale: Date.now() - entry.fetchedAt > TTL_MS };
}

export function writeProfile(pubkey: string, meta: Metadata): void {
  const cache = readAll();
  cache[pubkey] = { meta, fetchedAt: Date.now() };

  const keys = Object.keys(cache);
  if (keys.length > MAX_ENTRIES) {
    // Oldest-fetched first — an approximation of LRU that needs no read bookkeeping.
    keys
      .sort((a, b) => cache[a].fetchedAt - cache[b].fetchedAt)
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete cache[k]);
  }
  writeAll(cache);
}

/**
 * Drop a cached profile. Call after publishing a kind-0 event, or the author keeps seeing
 * their own pre-edit profile for up to the TTL — exactly the "I saved it and nothing
 * changed" report this cache would otherwise cause.
 */
export function invalidateProfile(pubkey: string): void {
  const cache = readAll();
  if (cache[pubkey]) {
    delete cache[pubkey];
    writeAll(cache);
  }
}

/** Escape hatch for "everything looks stale" — not wired to UI, useful from the console. */
export function clearProfileCache(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to do; an unavailable store has no cache to clear.
  }
}
