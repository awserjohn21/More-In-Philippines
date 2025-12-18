import { SimplePool, nip19, kinds, type Event, getPublicKey, finalizeEvent } from "nostr-tools";
import { Relay, Filter} from 'nostr-tools';
import { sha256 } from "@noble/hashes/sha256";
import axios from "axios";

import { useNostrState } from "../States/NostrStates";

const pool = new SimplePool();
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol/",
  "wss://nostr.wine/"
];

const PRIMARY_SERVERS = useNostrState.getState().servers;
const BACKUP_SERVERS = JSON.parse(localStorage.getItem("servers") || "[]");

const serversToUse: string[] =
PRIMARY_SERVERS && PRIMARY_SERVERS.length > 0
  ? PRIMARY_SERVERS
  : BACKUP_SERVERS;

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
export const publishMetadataExtension = async (displayName: string, bio: string, lnUrl: string, fileUrl?: string, bannerUrl?: string ) => {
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
          about: bio,
          lud16: lnUrl,
          picture: fileUrl ?? undefined,
          banner: bannerUrl ?? undefined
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

  const relay = await Relay.connect(DEFAULT_RELAYS[0]);
  const allRelays = new Set<string>();
  const filter: Filter = { kinds: [10002], authors, limit: 10 };

  const sub = relay.subscribe([filter], {
    onevent(event) {
      const urlTags = event.tags
        .filter(tag => tag[0] === "r")
        .map(tag => tag[1]);

      urlTags.forEach((url) => allRelays.add(url));

      // ❗ fix: only update if non-empty
      if (urlTags.length > 0) {
        useNostrState.getState().setRelays(urlTags);
      }
    },
  });

  await new Promise((res) => setTimeout(res, 3000));

  sub.close();
  relay.close();

  const finalList = Array.from(allRelays);

  // ❗ Return the relays properly
  return finalList.length > 0 ? finalList : DEFAULT_RELAYS;
};


// ===============================================================================
// ====================== **Publish Relay List** =================================
// ===============================================================================
export const publishRelayListExt =  async(relays: string[]) => {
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

  await pool.publish(DEFAULT_RELAYS, signedEvent)

  // ✅ Save relays to localStorage after publish attempt
  try {
    localStorage.setItem("relays", JSON.stringify(relays));
    console.log("📦 Saved relay list to localStorage:", relays);
  } catch (err) {
    console.error("Failed to save relays to localStorage:", err);
  }
}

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

  // ❗ If nothing found → force AWS mode
  if (finalList.length === 0) {
    useNostrState.getState().setServerType("aws");
    localStorage.setItem("serverType", "aws");
    return [];
  }

  // Otherwise → Blossom mode
  useNostrState.getState().setServerType("blossom");
  localStorage.setItem("serverType", "blossom");

  // Also update servers list
  useNostrState.getState().setServers(finalList);
  localStorage.setItem("servers", JSON.stringify(finalList));

  return finalList;
};



// ===============================================================================
// ====================== **Publish Media Server List** ==========================
// ===============================================================================
export const publishServerListExt = async (servers: string[])  => {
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

  await pool.publish(DEFAULT_RELAYS, signedEvent)

  // ✅ Save relays to localStorage after publish attempt
  try {
    localStorage.setItem("servers", JSON.stringify(servers));
    console.log("📦 Saved relay list to localStorage:", servers);
  } catch (err) {
    console.error("Failed to save relays to localStorage:", err);
  }
}

export const uploadBlossomExt = async(file: File) => {
    const blossomBaseUrl = serversToUse[0];

    // Normalize URL: trim spaces + remove trailing slashes
    const base = blossomBaseUrl.trim().replace(/\/+$/, "");
    const blossomUrl = `${base}/upload`;
    
    if (!window.nostr) {
      alert("nos2x extension (NIP-07) not detected.");
      return;
  }

  if (!file) {
      alert("Please select a file first.");
      return;
  }

  try {
      // Convert file to bytes
      const fileBytes = new Uint8Array(await file.arrayBuffer());

      // Compute SHA-256 hash
      const sha = sha256(fileBytes);
      const shaHex = Array.from(sha)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");

      // Get Nostr pubkey via NIP-07
      const pubkey = await window.nostr.getPublicKey();
      const created_at = Math.floor(Date.now() / 1000);
      const expiration = created_at + 3600;

      // Build unsigned event
      const unsignedEvent = {
          kind: 24242,
          pubkey,
          created_at,
          content: `Upload ${file.name}`,
          tags: [
              ["t", "upload"],
              ["x", shaHex],
              ["expiration", expiration.toString()],
          ],
      };

      // Sign with nos2x
      const signedEvent = await window.nostr.signEvent(unsignedEvent);
      const authHeader = btoa(JSON.stringify(signedEvent));

      // Upload to Blossom endpoint
      const response = await axios.put(blossomUrl, file, {
          headers: {
              "Content-Type": file.type || "application/octet-stream",
              Authorization: `Nostr ${authHeader}`,
          },
          maxBodyLength: Infinity,
      });

      return response.data.url;
  } catch (error) {
      console.error("Blossom upload error:", error);
      throw error;
  } 
}