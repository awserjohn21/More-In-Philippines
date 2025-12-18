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
// ============= ** Publish Metadata Manually using nsec ** ======================
// ===============================================================================
export const publishMetadata = async (nsec: string, displayName: string, bio: string, lnUrl: string, profilePicture?: string, banner?: string) => {
  console.log(typeof nsec);

  const metadata ={ 
    displayName: displayName,
    display_name: displayName,
    about: bio,
    lud16: lnUrl,
    picture: profilePicture,
    banner: banner
  }

  if (!nsec) throw new Error("No private key found in localStorage")

  const{type, data} = nip19.decode(nsec);

  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }
  
  const pubkey = getPublicKey(data);

  const event = {
    kind: 0,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: JSON.stringify(metadata),
    pubkey: pubkey,
  };

  const signedEvent =  finalizeEvent(event, data);

  console.log("Metadata Published");
  await pool.publish(relaysToUse, signedEvent)
};


// ===============================================================================
// ==================  ** Publish Badge to confirm is lawyer ** ==================
// ===============================================================================
export const publishBadge = async (seckey: string, badge: any) => {
  // const RELAYS: string[] = useNostrState.getState().relays;
  
  const { type, data: sk } = nip19.decode(seckey);
  if (type !== "nsec") {
    throw new Error("Not a valid nsec key");
  }

  const signedEvent =  finalizeEvent(badge, sk);

  // Publish to all relays and log results
  // const publishPromises = relaysToUse.map(async (url) => {
  //   try {
  //     await pool.publish([url], signedEvent);
  //     console.log(`✅ Published to ${url}`);
  //   } catch (err) {
  //     console.error(`❌ Failed to publish to ${url}:`, err);
  //   }
  // });

  await pool.publish(relaysToUse, signedEvent)

  // Wait for all relay results
  // await Promise.all(publishPromises);
}

// ===============================================================================
// ========= ** Publish Relay List (NIP65) Manually using nsec ** ================
// ===============================================================================
export const publishRelayList = async (nsec: string, relays: string[]) => {

  const{type, data} = nip19.decode(nsec);

  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }

  const pubkey = getPublicKey(data);

  const event = {
    kind: 10002,
    created_at: Math.floor(Date.now() / 1000),
    tags: relays.map(r => ["r", r]),
    content: "",
    pubkey: pubkey,
  };

  const signedEvent =  finalizeEvent(event, data);

  console.log("Relay List Published");
  await pool.publish(relaysToUse, signedEvent)
};

// ===============================================================================
// =========== ** Publish Server List Manually using nsec ** =====================
// ===============================================================================
export const publishServerList = async (nsec: string, servers: string[]) => {

  const{type, data} = nip19.decode(nsec);

  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }

  const pubkey = getPublicKey(data);

  const event = {
    kind: 10063,
    created_at: Math.floor(Date.now() / 1000),
    tags: servers.map(server => ["server", server]),
    content: "",
    pubkey: pubkey,
  };

  const signedEvent =  finalizeEvent(event, data);

  console.log("Server List Published");
  await pool.publish(relaysToUse, signedEvent)
};