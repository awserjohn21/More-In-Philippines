import { SimplePool, nip19, kinds } from "nostr-tools";
import { Relay, Filter } from 'nostr-tools';

import { useNostrState, isRetiredRelay } from "../States/NostrStates";
import { getNamespacedAccountInfo } from "./AuthContext";
import { rankRelays } from "./relayScoring";
import { readProfile, writeProfile } from "./nostrProfileCache";

const pool = new SimplePool();
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

/** Fallback Blossom server used when a user hasn't configured one yet (e.g. during signup). */
export const DEFAULT_SERVERS = ["https://blossom.primal.net"];

/** Fetches the list of media servers from the Nostr state, localStorage, or the default. */
export function getServers(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("servers") || "[]");

  if (state.servers.length > 0) return state.servers;
  if (backup.length > 0) return backup;
  return DEFAULT_SERVERS;
}

/**
 * Returns the user's actively-nominated Blossom server (AD-101 M8), or `null` if they haven't
 * configured one -- distinct from `getServers()`, which falls back to `DEFAULT_SERVERS`, a
 * hardcoded default nobody actually chose. Chat attachments should route to a nominated server
 * only when this returns non-null; otherwise they go to our own default `CHAT_BLOSSOM_URL`
 * (M2's original, still-baseline behavior). Also `null` when the user has switched
 * `serverType` away from `"blossom"` (e.g. back to S3) -- that switch is a statement they don't
 * want Blossom used for their media at all, chat attachments included.
 */
export function getNominatedServer(): string | null {
  const state = useNostrState.getState();
  if (state.serverType !== "blossom") return null;
  const backup = JSON.parse(localStorage.getItem("servers") || "[]");
  const servers = state.servers.length > 0 ? state.servers : backup;
  return servers.length > 0 ? servers[0] : null;
}

/** Fetches the list of relays from the Nostr state or localStorage. */
function getRelays(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("relays") || "[]");

  return state.relays.length > 0 ? state.relays : backup;
}

/** Decodes bech32 npub to hex pubkey; returns null on invalid. */
export const convertToHex = (npub: string): string | null => {
  try {
    const decoded = nip19.decode(npub);
    return decoded.type === 'npub' ? decoded.data : null;
  } catch (error) {
    console.error("Invalid npub", error);
    return null;
  }
};

// ===============================================================================
// ========================== ** Fetch Metadata ** ===============================
// ===============================================================================
/**
 * A kind-0 profile's content, as this app writes and reads it.
 *
 * Every field is optional because a kind-0 event is whatever its author published — a profile
 * from any other Nostr client will carry some subset of these and possibly keys we never read.
 *
 * The three name keys are all live and none can be dropped: `publishMetadata` (nsec path) writes
 * `displayName` and `display_name`, `publishMetadataExtension` writes `display_name` and
 * `DisplayName`, and different readers reach for different ones. That inconsistency is a real
 * bug — an extension-signed profile has no `displayName`, so readers that check it first fall
 * through — but it is a publish-path bug, not something to "fix" by narrowing this type, which
 * would only hide which readers are affected.
 */
/**
 * The display name from whichever of the three keys a profile actually carries.
 *
 * `publishMetadata` (nsec) writes `displayName` and `display_name`;
 * `publishMetadataExtension` writes `display_name` and `DisplayName`. A reader that checks only
 * `displayName` therefore finds nothing on an extension-signed profile and falls through to the
 * raw npub -- which is exactly what the lawyer list did.
 *
 * `display_name` is checked first: it is the NIP-01 convention and the one key both publish
 * paths agree on.
 */
export function resolveDisplayName(meta: Metadata | null | undefined): string | undefined {
  if (!meta) return undefined;
  const candidates = [meta.display_name, meta.DisplayName, meta.displayName, meta.name];
  return candidates.find((v) => typeof v === "string" && v.trim().length > 0)?.trim();
}

export interface Metadata {
  display_name?: string;
  DisplayName?: string;
  displayName?: string;
  name?: string;
  about?: string;
  lud16?: string;
  picture?: string;
  banner?: string;
  address?: string;
  country?: string;
  geohash?: string;
  label?: string;
  registryWebsite?: string;
  specialization?: string[];
}

/** Matches a bio/`about` value that is *entirely* an image reference (a base64 data URI, or a
 * URL ending in a common image extension) rather than real bio text — the signature of a
 * historical bug (fixed in `d9440e27`) where a positional-argument `publishMetadata` call put
 * the uploaded picture URL into `about` instead of `picture`. Anchored to the whole string, not
 * a substring match, so a bio that merely mentions a URL in passing isn't flagged. */
const IMAGE_REFERENCE_PATTERN =
  /^(?:data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+|https?:\/\/\S+\.(?:jpe?g|png|gif|webp|svg|bmp)(?:\?\S*)?)$/i;

export const looksLikeImageReference = (value?: string): boolean =>
  Boolean(value && IMAGE_REFERENCE_PATTERN.test(value.trim()));

/** Returns `value` unless it looks like a stray image reference (see above), in which case it
 * returns `""` — use wherever a Nostr `about`/bio field is loaded into UI state. */
export const sanitizeBio = (value?: string): string =>
  looksLikeImageReference(value) ? "" : (value ?? "");

/**
 * The relays a profile (kind 0) is published to and read from: the defaults plus the user's own.
 *
 * One list for both directions, and read in full (see `reachableProfileRelays`). Publishing used
 * to go to the 3 fastest of the author's relays and reading to the 3 fastest of a different
 * list, and "fastest" changes with the network, so a profile often sat where the reader never
 * looked and the lawyer showed as a bare npub.
 */
export function profileRelays(): string[] {
  return Array.from(new Set([...DEFAULT_RELAYS, ...getRelays()])).filter((url) => !isRetiredRelay(url));
}

/** Every currently reachable relay of `profileRelays()` (dead ones dropped, none capped). */
export async function reachableProfileRelays(): Promise<string[]> {
  const list = profileRelays();
  return rankRelays(pool, list, list.length);
}

/** Keeps the newest kind-0 per author: the last event to *arrive* can be an older edit. */
function newestProfiles(events: { pubkey: string; created_at: number; content: string }[]): Map<string, Metadata> {
  const newest = new Map<string, { created_at: number; content: string }>();
  for (const ev of events) {
    const current = newest.get(ev.pubkey);
    if (!current || ev.created_at > current.created_at) newest.set(ev.pubkey, ev);
  }
  const result = new Map<string, Metadata>();
  for (const [pubkey, ev] of newest) {
    try {
      result.set(pubkey, JSON.parse(ev.content) as Metadata);
    } catch {
      // Malformed profile content: leave that author as a miss.
    }
  }
  return result;
}

/** Relays cap how many authors one filter may name, so a long roster goes out in slices. */
const PROFILE_BATCH_SIZE = 50;

async function queryProfiles(pubkeys: string[]): Promise<Map<string, Metadata>> {
  const relays = await reachableProfileRelays();
  const batches: string[][] = [];
  for (let i = 0; i < pubkeys.length; i += PROFILE_BATCH_SIZE) {
    batches.push(pubkeys.slice(i, i + PROFILE_BATCH_SIZE));
  }
  const events = (
    await Promise.all(
      batches.map((authors) =>
        pool.querySync(relays, { kinds: [kinds.Metadata], authors }, { maxWait: 5000 }).catch(() => []),
      ),
    )
  ).flat();
  const found = newestProfiles(events);
  for (const [pubkey, meta] of found) writeProfile(pubkey, meta);
  return found;
}

/**
 * Kind-0 metadata for many pubkeys in one relay round trip.
 *
 * Resolving a roster with one `fetchMetadata` per lawyer opened N requests per relay at once, and
 * public relays refuse that ("too many concurrent REQs"), so even lawyers who had published a
 * profile came back as bare npubs. Same cache and stale-while-revalidate rule as `fetchMetadata`;
 * a miss is not cached. Pubkeys with no profile are absent from the result.
 */
export const fetchMetadataMany = async (pubkeys: string[]): Promise<Map<string, Metadata>> => {
  const result = new Map<string, Metadata>();
  const misses: string[] = [];
  const stale: string[] = [];

  for (const pubkey of new Set(pubkeys)) {
    const cached = readProfile(pubkey);
    if (cached) {
      result.set(pubkey, cached.meta);
      if (cached.stale) stale.push(pubkey);
    } else {
      misses.push(pubkey);
    }
  }

  if (stale.length > 0) {
    void queryProfiles(stale).catch(() => {
      // Keep serving the cached copies; the next call retries.
    });
  }
  if (misses.length > 0) {
    for (const [pubkey, meta] of await queryProfiles(misses)) result.set(pubkey, meta);
  }
  return result;
};

/** Fetches kind-0 metadata for pubkey across all relays; returns the newest event's content by created_at, or null. */
const fetchMetadataFromRelays = async (pubkey: string): Promise<Metadata | null> => {
  const relays = await reachableProfileRelays();
  const event = await pool.get(relays, {
    kinds: [kinds.Metadata],
    authors: [pubkey],
    limit: 1,
  });

  if (!event) return null;

  try {
    return JSON.parse(event.content) as Metadata;
  } catch (err) {
    console.error("Failed to parse metadata", err);
    return null;
  }
};

/** Fixed `d` tag on the Host's kind-30000 host-group roster (NIP-51 Follow Set) -- the Host
 * operator's own pubkey already scopes it to "this instance", so no per-roster id is needed.
 * Must match `ROSTER_D_TAG` in `src-rust/src/components/services/nostr_roster.rs`. */
const HOST_GROUP_ROSTER_D_TAG = "host-group";

/**
 * Fetches the member pubkeys (hex) currently published in the Host's kind-30000 host-group
 * roster, straight from relays. This is a "verify what's actually live" check, not the primary
 * data source -- the admin panel reads current membership from
 * `GET /api/superadmin/host_group/roster` (Postgres, no relay round-trip) and only calls this
 * to confirm the last republish actually reached relays.
 */
export const fetchHostGroupRoster = async (hostPubkeyHex: string): Promise<string[]> => {
  const relays = await rankRelays(pool, getRelays());
  const event = await pool.get(relays, {
    kinds: [30000],
    authors: [hostPubkeyHex],
    "#d": [HOST_GROUP_ROSTER_D_TAG],
    limit: 1,
  });

  if (!event) return [];
  return event.tags.filter((t) => t[0] === "p").map((t) => t[1]);
};

/**
 * Relay fetches currently in flight, so concurrent callers for the same pubkey share one
 * round trip instead of racing duplicates. The dashboard, the booking page and the screening
 * picker all resolve overlapping sets of lawyers, and on a cold cache they mount close enough
 * together to issue the same query several times over.
 */
const inFlight = new Map<string, Promise<Metadata | null>>();

function fetchOnce(pubkey: string): Promise<Metadata | null> {
  const existing = inFlight.get(pubkey);
  if (existing) return existing;
  const p = fetchMetadataFromRelays(pubkey).finally(() => inFlight.delete(pubkey));
  inFlight.set(pubkey, p);
  return p;
}

/**
 * Cached kind-0 lookup. Same signature as before, so all eighteen call sites get this for
 * free — the round trip was being repeated on every mount of every screen that shows a name.
 *
 * Stale-while-revalidate: a fresh hit returns immediately, a stale one returns immediately
 * *and* refreshes in the background, so a stale name is shown for at most one render rather
 * than until its TTL expires. Only a genuine miss waits on the relays.
 *
 * A miss is not cached. "No kind-0 published yet" is a state that changes the moment the user
 * saves a profile, and caching it would keep showing a shortened npub long after they had.
 */
export const fetchMetadata = async (pubkey: string): Promise<Metadata | null> => {
  const cached = readProfile(pubkey);
  if (cached) {
    if (cached.stale) {
      void fetchOnce(pubkey)
        .then((fresh) => {
          if (fresh) writeProfile(pubkey, fresh);
        })
        .catch(() => {
          // Keep serving the cached copy; the next call retries.
        });
    }
    return cached.meta;
  }

  const meta = await fetchOnce(pubkey);
  if (meta) writeProfile(pubkey, meta);
  return meta;
};

/**
 * Fetches the `r`-tag values from a pubkey's most recent event of the given kind.
 *
 * Walks candidate relays in health order until one actually connects, and
 * returns `[]` only once every one of them has failed. This previously
 * connected to `DEFAULT_RELAYS[0]` alone and let `Relay.connect`'s rejection
 * escape, which turned a single unreachable relay into a hard failure for
 * every caller — and because relay discovery gates `resolveMlsRelays`, that
 * took the entire MLS chat handshake down with it (no key package published,
 * no group created, no welcome sent) while the UI just sat at "Connecting…".
 *
 * `[]` is the shape callers already handle for "found nothing" (see
 * `fetchDmRelays`, which documents that callers apply their own
 * `DEFAULT_RELAYS` fallback) and is exactly what the `timeoutMs` race below
 * has always returned, so reporting an unreachable relay the same way keeps
 * this function's contract internally consistent rather than having two
 * different outcomes for "couldn't get the data".
 *
 * Note it stops at the first relay it can *connect* to, rather than trying the
 * rest when that relay returns nothing: an account that has simply never
 * published a relay list is a normal case, and continuing would multiply this
 * function's timeout by the relay count on exactly the brand-new-account path
 * that most needs to stay fast.
 */
async function fetchRTagsForKind(pubkeyHex: string, kind: number, timeoutMs = 3000): Promise<string[]> {
  const filter: Filter = { kinds: [kind], authors: [pubkeyHex], limit: 10 };
  // Full length, so this only ever reorders (reachable first) and never drops a
  // candidate -- rankRelays already falls back to the unranked list when too
  // few probes come back reachable.
  const candidates = await rankRelays(pool, DEFAULT_RELAYS, DEFAULT_RELAYS.length);

  for (const url of candidates) {
    let relay: Relay;
    try {
      relay = await Relay.connect(url);
    } catch {
      continue; // unreachable — try the next candidate rather than giving up
    }

    const found = new Set<string>();
    let earlyResolve!: () => void;
    const done = new Promise<void>((res) => { earlyResolve = res; });

    const sub = relay.subscribe([filter], {
      onevent(event) {
        // Filtered here, not just at the localStorage layer (NostrStates.tsx's
        // sanitizeRelays), because this is a live fetch of a *published* Nostr event -- a
        // retired relay baked into a historical kind 10002/10050 event can never be cleaned
        // up locally; it resurfaces every time this function fetches that event fresh.
        const urlTags = event.tags
          .filter(tag => tag[0] === "r")
          .map(tag => tag[1])
          .filter((url) => !isRetiredRelay(url));

        urlTags.forEach((url) => found.add(url));

        if (urlTags.length > 0) {
          earlyResolve();
        }
      },
      // The relay has sent everything it holds: an account with no list ends here, not on
      // the timer, which stays only for a relay that never answers.
      oneose() {
        earlyResolve();
      },
    });

    await Promise.race([done, new Promise<void>((res) => setTimeout(res, timeoutMs))]);

    sub.close();
    relay.close();

    return Array.from(found);
  }

  return [];
}

/** Fetches the user's relay list (kind 10002) from the primary relay. */
export const fetchRelays = async () => {
  const pk = getNamespacedAccountInfo();
  const urlTags = await fetchRTagsForKind(pk.pubkey as string, 10002);

  if (urlTags.length > 0) {
    useNostrState.getState().setRelays(urlTags);
    return urlTags;
  }

  return DEFAULT_RELAYS;
};

/**
 * Relay lists are cached for DM_RELAY_CACHE_TTL_MS, empty results included: every 1:1
 * chat open awaits this for both parties, and an account with no published list (most
 * of ours) waits out both 3s lookups. A list published meanwhile shows up within the
 * TTL; callers always union DEFAULT_RELAYS, so staleness costs redundancy, never
 * reachability.
 */
const DM_RELAY_CACHE_TTL_MS = 10 * 60_000;
const dmRelayCache = new Map<string, { at: number; relays: Promise<string[]> }>();

/** Memory only: tests use this to simulate a page reload, which keeps session storage. */
export function __resetDmRelayCache(): void {
  dmRelayCache.clear();
}

/** Survives a reload, which would otherwise repeat every lookup. Public data, per tab. */
const dmRelaySessionKey = (pubkeyHex: string) => `ad-dm-relays:${pubkeyHex}`;

function readSessionDmRelays(pubkeyHex: string): { at: number; relays: string[] } | null {
  try {
    const raw = sessionStorage.getItem(dmRelaySessionKey(pubkeyHex));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: unknown; relays?: unknown };
    if (typeof parsed.at !== "number" || !Array.isArray(parsed.relays)) return null;
    return { at: parsed.at, relays: parsed.relays.filter((r): r is string => typeof r === "string") };
  } catch {
    return null;
  }
}

function writeSessionDmRelays(pubkeyHex: string, at: number, relays: string[]): void {
  try {
    sessionStorage.setItem(dmRelaySessionKey(pubkeyHex), JSON.stringify({ at, relays }));
  } catch {
    // Blocked or full storage only costs a lookup on the next reload.
  }
}

const lookupDmRelays = async (pubkeyHex: string): Promise<string[]> => {
  const dmRelays = await fetchRTagsForKind(pubkeyHex, 10050);
  if (dmRelays.length > 0) {
    return dmRelays;
  }
  return fetchRTagsForKind(pubkeyHex, 10002);
};

/**
 * Fetches a pubkey's NIP-17 DM relay list (kind 10050), falling back to
 * their general relay list (kind 10002) if they haven't published one.
 * Returns `[]` if neither exists — callers apply their own final fallback
 * (e.g. DEFAULT_RELAYS), since "what did I find" and "what should I use"
 * are different concerns for a caller looking up an arbitrary peer.
 * Cached per pubkey (see DM_RELAY_CACHE_TTL_MS); the returned array is shared, so
 * callers must not mutate it.
 */
export const fetchDmRelays = (pubkeyHex: string): Promise<string[]> => {
  const cached = dmRelayCache.get(pubkeyHex);
  if (cached && Date.now() - cached.at < DM_RELAY_CACHE_TTL_MS) {
    return cached.relays;
  }
  const stored = readSessionDmRelays(pubkeyHex);
  if (stored && Date.now() - stored.at < DM_RELAY_CACHE_TTL_MS) {
    const restored = { at: stored.at, relays: Promise.resolve(stored.relays) };
    dmRelayCache.set(pubkeyHex, restored);
    return restored.relays;
  }
  const entry = { at: Date.now(), relays: lookupDmRelays(pubkeyHex) };
  dmRelayCache.set(pubkeyHex, entry);
  void entry.relays.then((relays) => writeSessionDmRelays(pubkeyHex, entry.at, relays), () => {});
  // A failed lookup is not cached, so the next caller retries instead of inheriting it.
  entry.relays.catch(() => {
    if (dmRelayCache.get(pubkeyHex) === entry) {
      dmRelayCache.delete(pubkeyHex);
    }
  });
  return entry.relays;
};

/** Fetches the user's media server list (kind 10063) from the primary relay. */
export const fetchServers = async (): Promise<string[]> => {
  const pk = getNamespacedAccountInfo();
  const authors = [pk.pubkey as string];

  const relay = await Relay.connect(DEFAULT_RELAYS[0]);
  const foundServers = new Set<string>();

  const filter: Filter = { kinds: [10063], authors, limit: 10 };

  let earlyResolve!: () => void;
  const done = new Promise<void>((res) => { earlyResolve = res; });

  const sub = relay.subscribe([filter], {
    onevent(event) {
      const urlTags = event.tags
        .filter(tag => tag[0] === "server")
        .map(tag => tag[1]);

      urlTags.forEach(url => foundServers.add(url));
      if (urlTags.length > 0) {
        earlyResolve();
      }
    }
  });

  await Promise.race([done, new Promise<void>(res => setTimeout(res, 5000))]);

  sub.close();
  relay.close();

  const finalList = Array.from(foundServers);

  if (finalList.length === 0) {
    useNostrState.getState().setServerType("aws");
    localStorage.setItem("serverType", "aws");
    return [];
  }

  useNostrState.getState().setServerType("blossom");
  localStorage.setItem("serverType", "blossom");

  useNostrState.getState().setServers(finalList);
  localStorage.setItem("servers", JSON.stringify(finalList));

  return finalList;
};