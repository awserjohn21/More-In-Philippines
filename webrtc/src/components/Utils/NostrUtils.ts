import { SimplePool, nip19, kinds, type Event, getPublicKey, finalizeEvent } from "nostr-tools";
import { FaSmokingBan } from "react-icons/fa";

const pool = new SimplePool();
const RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol/",
  "wss://nostr.wine/"
];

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

export const fetchMetadata = async (pubkey: string): Promise<any | null> => {
  return new Promise((resolve, reject) => {
    // getSigningKey();
    try {
      const sub = pool.subscribeMany(
        RELAYS,
        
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

export const publishMetadata = async (seckey: string, displayName: string, profilePicture?: string) => {
  const metadata ={ 
    displayName: displayName,
    display_name: displayName,
    picture: profilePicture,
  }

  const { type, data: sk } = nip19.decode(seckey);
  if (type !== "nsec") {
    throw new Error("Not a valid nsec key");
  }

  const pubkey = getPublicKey(sk);

  const event = {
    kind: 0,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: JSON.stringify(metadata),
    pubkey: pubkey,
  };

  const signedEvent =  finalizeEvent(event, sk);

  // Publish to all relays and log results
  // const publishPromises = RELAYS.map(async (url) => {
  //   try {
  //     await pool.publish([url], signedEvent);
  //     console.log(`✅ Published to ${url}`);
  //   } catch (err) {
  //     console.error(`❌ Failed to publish to ${url}:`, err);
  //   }
  // });

  // const publishPromises = async () => {
  //   try {
  //     await pool.publish(RELAYS, signedEvent)
  //     console.log(`✅ Published to ${RELAYS}`);
  //   } catch (error) {
  //     console.error(`❌ Failed to publish:`, error);
  //   }
  // }

  console.log("Metadata Published");
  await pool.publish(RELAYS, signedEvent)
  // await (publishPromises)

  // Wait for all relay results
  // await Promise.all(publishPromises);
}


export const publishBadge = async (seckey: string, badge: any) => {
  
  const { type, data: sk } = nip19.decode(seckey);
  if (type !== "nsec") {
    throw new Error("Not a valid nsec key");
  }

  const signedEvent =  finalizeEvent(badge, sk);

  // Publish to all relays and log results
  const publishPromises = RELAYS.map(async (url) => {
    try {
      await pool.publish([url], signedEvent);
      console.log(`✅ Published to ${url}`);
    } catch (err) {
      console.error(`❌ Failed to publish to ${url}:`, err);
    }
  });

  // Wait for all relay results
  await Promise.all(publishPromises);
}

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

// const publishMetadata = async (displayName: string) => {
//   if (!window.nostr) {
//     throw new Error("NIP-07 signer not found. Install Alby or another extension.");
//   }

//   const pubkey = await window.nostr.getPublicKey();

//   const event = {
//     kind: 0,
//     created_at: Math.floor(Date.now() / 1000),
//     tags: [],
//     content: JSON.stringify({
//       name: displayName,
//     }),
//     pubkey,
//   };

//   // Ask the extension to sign the event
//   const signedEvent = await window.nostr.signEvent(event);

//   // Publish to relays
//   const relays = ['wss://relay.damus.io', 'wss://relay.snort.social'];
//   for (const url of relays) {
//     const relay = relayInit(url);
//     await relay.connect();

//     relay.on('connect', () => {
//       const pub = relay.publish(signedEvent);
//       pub.on('ok', () => console.log(`Published to ${url}`));
//       pub.on('failed', (reason) => console.error(`Failed to publish to ${url}:`, reason));
//     });

//     relay.on('error', () => {
//       console.error(`Failed to connect to ${url}`);
//     });
//   }
// };
