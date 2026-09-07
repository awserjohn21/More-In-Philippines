import { SimplePool, nip19, kinds } from "nostr-tools";
import { Relay, Filter } from 'nostr-tools';

import { useNostrState } from "../States/NostrStates";
import { getNamespacedAccountInfo } from "./AuthContext";

const pool = new SimplePool();
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.nostr.band",
  "ws://192.168.1.216:7777",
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

/** Fetches kind-0 metadata for pubkey across all relays; returns the newest event's content by created_at, or null. */
export const fetchMetadata = async (pubkey: string): Promise<Metadata | null> => {
  const relays = getRelays();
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

/** Fetches the `r`-tag values from a pubkey's most recent event of the given kind. */
async function fetchRTagsForKind(pubkeyHex: string, kind: number, timeoutMs = 3000): Promise<string[]> {
  const relay = await Relay.connect(DEFAULT_RELAYS[0]);
  const found = new Set<string>();
  const filter: Filter = { kinds: [kind], authors: [pubkeyHex], limit: 10 };

  let earlyResolve!: () => void;
  const done = new Promise<void>((res) => { earlyResolve = res; });

  const sub = relay.subscribe([filter], {
    onevent(event) {
      const urlTags = event.tags
        .filter(tag => tag[0] === "r")
        .map(tag => tag[1]);

      urlTags.forEach((url) => found.add(url));

      if (urlTags.length > 0) {
        earlyResolve();
      }
    },
  });

  await Promise.race([done, new Promise<void>((res) => setTimeout(res, timeoutMs))]);

  sub.close();
  relay.close();

  return Array.from(found);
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
 * Fetches a pubkey's NIP-17 DM relay list (kind 10050), falling back to
 * their general relay list (kind 10002) if they haven't published one.
 * Returns `[]` if neither exists — callers apply their own final fallback
 * (e.g. DEFAULT_RELAYS), since "what did I find" and "what should I use"
 * are different concerns for a caller looking up an arbitrary peer.
 */
export const fetchDmRelays = async (pubkeyHex: string): Promise<string[]> => {
  const dmRelays = await fetchRTagsForKind(pubkeyHex, 10050);
  if (dmRelays.length > 0) {
    return dmRelays;
  }
  return fetchRTagsForKind(pubkeyHex, 10002);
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