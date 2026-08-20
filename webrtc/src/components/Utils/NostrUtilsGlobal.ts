import { SimplePool, nip19, kinds, type Event } from "nostr-tools";
import { Relay, Filter } from 'nostr-tools';

import { useNostrState, isRetiredRelay } from "../States/NostrStates";
import { getNamespacedAccountInfo } from "./AuthContext";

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
interface Metadata {
  display_name?: string;
  DisplayName?: string;
  name?: string;
  about?: string;
  lud16?: string;
  picture?: string;
  banner?: string;
  // Add other fields as needed
}

/** Fetches kind-0 metadata for pubkey from relays; returns parsed metadata or null. */
export const fetchMetadata = async (pubkey: string): Promise<any | null> => {
  const relays = getRelays();
  return new Promise((resolve, reject) => {
    try {
      const sub = pool.subscribeMany(
        relays,
        {
          kinds: [kinds.Metadata],
          authors: [pubkey],
          limit: 1,
        },
        {
          onevent(event: Event, relayUrl?: string) {
            console.log(`✅ Received event from relay: ${relayUrl}`);
            try {
              const metadata: Metadata = JSON.parse(event.content);
              resolve(metadata);
              sub.close();
            } catch (err) {
              console.error("Failed to parse metadata", err);
              resolve(null);
            }
          },
          oneose(relayUrl?: string) {
            console.log(`🔒 End of stream from relay: ${relayUrl}`);
            setTimeout(() => {
              sub.close();
              resolve(null);
            }, 1000);
          },
        }
      );
    } catch (error) {
      console.error("Failed to connect to relay", error);
      reject(error);
    }
  });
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