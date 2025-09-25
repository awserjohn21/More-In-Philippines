import { SimplePool, nip19, kinds, type Event, getPublicKey, finalizeEvent } from "nostr-tools";

const pool = new SimplePool();
const RELAYS = [
  "wss://relay.damus.io",
  // "wss://relay.snort.social",
  // "wss://relay.primal.net",
  // "wss://nos.lol/",
  // "wss://nostr.wine/"
];

export const convertToHex = (npub: string): string | null => {
  try {
    const decoded = nip19.decode(npub);
    // console.log(npub, ": ", decoded);
    return decoded.type === 'npub' ? decoded.data : null;
  } catch (error) {
    console.error("Invalid npub", error);
    return null;
  }
};



export const fetchMetadata = async (pubkey: string): Promise<any | null> => {
  return new Promise((resolve, reject) => {
    getSigningKey();
    try {
      const sub = pool.subscribeMany(
        RELAYS,
        [
          {
            kinds: [kinds.Metadata],
            authors: [pubkey],
            limit: 1,
          },
        ],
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



// testing only
export const getSigningKey = async () => {
const nsec = "[redacted]";

// Decode it → returns { type: "nsec", data: Uint8Array }
const { type, data: sk } = nip19.decode(nsec);

if (type !== "nsec") {
  throw new Error("Not a valid nsec key");
}

const pk = getPublicKey(sk);

const unsignedEvent = {
  kind: 0,
  created_at: Math.floor(Date.now() / 1000),
  tags: [],
  content: JSON.stringify({
  }),
  pubkey: pk,
};

const event = finalizeEvent(unsignedEvent, sk);
console.log(JSON.stringify(["EVENT", event]));
}