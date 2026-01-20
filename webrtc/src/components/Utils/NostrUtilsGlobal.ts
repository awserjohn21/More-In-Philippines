import { SimplePool, nip19, kinds, type Event } from "nostr-tools";
import { Relay, Filter } from 'nostr-tools';

import { useNostrState } from "../States/NostrStates";

const pool = new SimplePool();
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol/",
  "wss://nostr.wine/"
];

function getServers(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("servers") || "[]");

  return state.servers.length > 0 ? state.servers : backup;
}

function getRelays(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("relays") || "[]");

  return state.relays.length > 0 ? state.relays : backup;
}

// ===============================================================================
// ====================== **Convert npub to hex** ================================
// ===============================================================================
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

// ===============================================================================
// ===================== ** Fetch List of Relays ** ==============================
// ===============================================================================
export const fetchRelays = async () => {
  const accountInfo = localStorage.getItem("accountInfo");
  const pk = accountInfo ? JSON.parse(accountInfo) : null;
  const authors = [pk.pubkey];

  const relay = await Relay.connect(DEFAULT_RELAYS[0]);
  const allRelays = new Set<string>();
  const filter: Filter = { kinds: [10002], authors, limit: 10 };

  const sub = relay.subscribe([filter], {
    onevent(event) {
      const urlTags = event.tags
        .filter(tag => tag[0] === "r")
        .map(tag => tag[1]);

      urlTags.forEach((url) => allRelays.add(url));

      if (urlTags.length > 0) {
        useNostrState.getState().setRelays(urlTags);
      }
    },
  });

  await new Promise((res) => setTimeout(res, 3000));

  sub.close();
  relay.close();

  const finalList = Array.from(allRelays);

  return finalList.length > 0 ? finalList : DEFAULT_RELAYS;
};

// ===============================================================================
// ===================== ** Fetch List of Media Servers ** =======================
// ===============================================================================
export const fetchServers = async (): Promise<string[]> => {
  const accountInfo = localStorage.getItem("accountInfo");
  const pk = accountInfo ? JSON.parse(accountInfo) : null;
  const authors = [pk.pubkey];

  const relay = await Relay.connect(DEFAULT_RELAYS[0]);
  const foundServers = new Set<string>();

  const filter: Filter = { kinds: [10063], authors, limit: 10 };

  const sub = relay.subscribe([filter], {
    onevent(event) {
      const urlTags = event.tags
        .filter(tag => tag[0] === "server")
        .map(tag => tag[1]);

      urlTags.forEach(url => foundServers.add(url));
    }
  });

  await new Promise(res => setTimeout(res, 5000));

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