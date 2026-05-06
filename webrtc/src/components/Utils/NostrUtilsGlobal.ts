import { SimplePool, nip19, kinds, type Event } from "nostr-tools";
import { Relay, Filter } from 'nostr-tools';

import { useNostrState } from "../States/NostrStates";
import { getNamespacedAccountInfo } from "./AuthContext";

const pool = new SimplePool();
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol/",
  "wss://nostr.wine/"
];

/** Fetches the list of media servers from the Nostr state or localStorage. */
export function getServers(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("servers") || "[]");

  return state.servers.length > 0 ? state.servers : backup;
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

/** Fetches the user's relay list (kind 10002) from the primary relay. */
export const fetchRelays = async () => {
  const pk = getNamespacedAccountInfo();
  const authors = [pk.pubkey as string];

  const relay = await Relay.connect(DEFAULT_RELAYS[0]);
  const allRelays = new Set<string>();
  const filter: Filter = { kinds: [10002], authors, limit: 10 };

  let earlyResolve!: () => void;
  const done = new Promise<void>((res) => { earlyResolve = res; });

  const sub = relay.subscribe([filter], {
    onevent(event) {
      const urlTags = event.tags
        .filter(tag => tag[0] === "r")
        .map(tag => tag[1]);

      urlTags.forEach((url) => allRelays.add(url));

      if (urlTags.length > 0) {
        useNostrState.getState().setRelays(urlTags);
        earlyResolve();
      }
    },
  });

  await Promise.race([done, new Promise<void>((res) => setTimeout(res, 3000))]);

  sub.close();
  relay.close();

  const finalList = Array.from(allRelays);

  return finalList.length > 0 ? finalList : DEFAULT_RELAYS;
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