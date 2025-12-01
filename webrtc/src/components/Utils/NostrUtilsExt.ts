import { SimplePool, nip19, kinds, type Event, getPublicKey, finalizeEvent } from "nostr-tools";
import { Relay, Filter} from 'nostr-tools';
import { useNostrState } from "../States/NostrStates";

const pool = new SimplePool();
export const DEFUALT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol/",
  "wss://nostr.wine/"
];

const PRIMARY_RELAYS = useNostrState.getState().relays;
const BACKUP_RELAYS = JSON.parse(localStorage.getItem("relays") || "[]");

const relaysToUse: string[] =
PRIMARY_RELAYS && PRIMARY_RELAYS.length > 0
  ? PRIMARY_RELAYS
  : BACKUP_RELAYS;

// ===============================================================================
// ====================== **Convert npub to hex** ================================
// ===============================================================================
export const convertToHex = (npub: string): string | null => {
  try {
    const decoded = nip19.decode(npub);
    // console.log(decoded.data);
    return decoded.type === 'npub' ? decoded.data : null;
    
  } catch (error) {
    console.error("Invalid npub", error);
    return null;
  }
};

// ===============================================================================
// ========================== ** Fetch Metadata ** ===============================
// ===============================================================================
export const fetchMetadata = async (pubkey: string): Promise<any | null> => {

  return new Promise((resolve, reject) => {
    // getSigningKey();
    try {
      const sub = pool.subscribeMany(
        relaysToUse,
          {
            kinds: [kinds.Metadata],
            authors: [pubkey],
            limit: 1,
          },
        
        {
          onevent(event: Event, relayUrl?: string) {
            console.log(`✅ Received event from relay: ${relayUrl}`);
            try {
              const metadata = JSON.parse(event.content);
              resolve(metadata); // ✅ raw JSON object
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
              resolve(null); // resolve null if nothing was found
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
// ================= ** Publish Metadata Using Extension ** ======================
// ===============================================================================
export const publishMetadataExtension = async (displayName: string, fileUrl?: string) => {
  // const RELAYS = useNostrState.getState().relays;
  try {
      const nostrExtension = (window as any).nostr;

      if (!nostrExtension || typeof nostrExtension.signEvent !== "function") {
          console.error("Nostr extension not found or doesn't support signEvent");
          return;
      }

      console.log("Nostr extension found");

      // Get the public key from the extension
      const pubkey = await nostrExtension.getPublicKey();

      // Prepare metadata
      const metadata = {
          display_name: displayName,
          DisplayName: displayName, // consider if both are necessary
          picture: fileUrl ?? undefined,
      };

      // Prepare event object
      const event = {
          kind: 0, // kind 0 = metadata
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          content: JSON.stringify(metadata),
          pubkey,
      };

      // Sign the event
      const signedEvent = await nostrExtension.signEvent(event);

      console.log("Signed metadata event:", signedEvent);

      await pool.publish(relaysToUse, signedEvent)

  } catch (err) {
      console.error("Error publishing metadata:", err);
  }
};




// ===============================================================================
// ===================== ** Fetch List of Relays ** ==============================
// ===============================================================================
export const fetchRelays = async () => {
  const accountInfo = localStorage.getItem("accountInfo");
  const pk = accountInfo ? JSON.parse(accountInfo) : null;
  const authors = [pk.pubkey];
  const relay = await Relay.connect(DEFUALT_RELAYS[0]);
  const allRelays = new Set<string>();
  const filter: Filter = { kinds: [10002], authors, limit: 10 };
  const sub = relay.subscribe([filter], {
    onevent(event){
      const urlTags = event.tags
        .filter(tag => tag[0] === 'r')
        .map(tag => tag[1]);
      urlTags.forEach((url) => allRelays.add(url));
      useNostrState.getState().setRelays(urlTags);
    }
  });

  setTimeout(() => {
    sub.close();
    relay.close();
  }, 5000);
  // localStorage.setItem("relays", JSON.stringify(useNostrState.getState().relays));
  console.log("List of Relays found:", useNostrState.getState().relays);
};

// ===============================================================================
// ====================== **Publish Relay List** =================================
// ===============================================================================
export async function publishRelayListExt(relays: string[]) {
  const nostr = (window as any).nostr;
  if (!nostr) throw new Error("NIP-07 extension not available.");

  const pubkey = await nostr.getPublicKey();

  const unsignedEvent = {
    kind: 10002,
    content: "",
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    tags: relays.map(r => ["r", r]),
  };

  const signedEvent = await nostr.signEvent(unsignedEvent);

  // Publish to each relay in the list
  // await Promise.all(
  //   relays.map(async (url) => {
  //     try {
  //       const relay = await Relay.connect(url);
  //       await relay.publish(signedEvent);
  //       relay.close();
  //     } catch (e) {
  //       console.warn("Failed to publish to relay:", url, e);
  //     }
  //   })
  // );

  await pool.publish(DEFUALT_RELAYS, signedEvent)

  // ✅ Save relays to localStorage after publish attempt
  try {
    localStorage.setItem("relays", JSON.stringify(relays));
    console.log("📦 Saved relay list to localStorage:", relays);
  } catch (err) {
    console.error("Failed to save relays to localStorage:", err);
  }
}

// ===============================================================================
// ===================== ** Fetch List of Media Servers ** ==============================
// ===============================================================================
export const fetchServers = async () => {
  const accountInfo = localStorage.getItem("accountInfo");
  const pk = accountInfo ? JSON.parse(accountInfo) : null;
  const authors = [pk.pubkey];
  const relay = await Relay.connect(DEFUALT_RELAYS[0]);
  const allRelays = new Set<string>();
  const filter: Filter = { kinds: [10063], authors, limit: 10 };
  const sub = relay.subscribe([filter], {
    onevent(event){
      const urlTags = event.tags
        .filter(tag => tag[0] === 'server')
        .map(tag => tag[1]);
      urlTags.forEach((url) => allRelays.add(url));
      useNostrState.getState().setServers(urlTags);
    }
  });

  setTimeout(() => {
    sub.close();
    relay.close();
  }, 5000);
  // localStorage.setItem("relays", JSON.stringify(useNostrState.getState().relays));
  console.log("List of Servers found:", useNostrState.getState().relays);
};

// ===============================================================================
// ====================== **Publish Media Server List** =================================
// ===============================================================================
export async function publishServerListExt(servers: string[]) {
  const nostr = (window as any).nostr;
  if (!nostr) throw new Error("NIP-07 extension not available.");

  const pubkey = await nostr.getPublicKey();

  const unsignedEvent = {
    kind: 10063,
    content: "",
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    tags: servers.map(server => ["server", server]),
  };

  const signedEvent = await nostr.signEvent(unsignedEvent);

  // Publish to each relay in the list
  // await Promise.all(
  //   relays.map(async (url) => {
  //     try {
  //       const relay = await Relay.connect(url);
  //       await relay.publish(signedEvent);
  //       relay.close();
  //     } catch (e) {
  //       console.warn("Failed to publish to relay:", url, e);
  //     }
  //   })
  // );

  await pool.publish(DEFUALT_RELAYS, signedEvent)

  // ✅ Save relays to localStorage after publish attempt
  try {
    localStorage.setItem("servers", JSON.stringify(servers));
    console.log("📦 Saved relay list to localStorage:", servers);
  } catch (err) {
    console.error("Failed to save relays to localStorage:", err);
  }
}

