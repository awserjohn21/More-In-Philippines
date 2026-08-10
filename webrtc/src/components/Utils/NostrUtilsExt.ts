import { SimplePool } from "nostr-tools";
import { sha256 } from "@noble/hashes/sha256";
import axios from "axios";
import { showAlert } from "./AlertContext";

import { useNostrState } from "../States/NostrStates";
import { PublishMetadataOptions } from "./NostrUtilsMan";

const pool = new SimplePool();
/** Default list of Nostr relays used for backup and metadata publishing. */
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.nostr.band",
  "ws://192.168.1.216:7777",
];

/** Stops all tracks (camera and microphone) in the local media stream. */
function getServers(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("servers") || "[]");

  return state.servers.length > 0 ? state.servers : backup;
}

/** Gets the current relay list from state or localStorage. */
function getRelays(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("relays") || "[]");

  return state.relays.length > 0 ? state.relays : backup;
}

/** Throws if no relay in `results` accepted the publish. */
function assertPublished(results: PromiseSettledResult<string>[]) {
  if (!results.some((r) => r.status === "fulfilled")) {
    throw new Error("Failed to publish event to any relay");
  }
}


// ===============================================================================
// ================= ** Publish Metadata Using Extension ** ======================
// ===============================================================================
export const publishMetadataExtension = async (options: PublishMetadataOptions) => {
  const { displayName, bio, lnUrl, profilePicture, banner, address, geohash, label, country, registryWebsite, specialization } = options;
  // const RELAYS = useNostrState.getState().relays;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
          picture: profilePicture ?? undefined,
          banner: banner ?? undefined,
          address: address ?? undefined,
          geohash: geohash ?? undefined,
          label: label ?? undefined,
          country: country ?? undefined,
          registryWebsite: registryWebsite ?? undefined,
          specialization: specialization ?? undefined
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

    const relays = getRelays();

    assertPublished(await Promise.allSettled(pool.publish(relays, signedEvent)))

  } catch (err) {
    console.error("Error publishing metadata:", err);
    throw err;
  }
};


// ===============================================================================
// ====================== **Publish Relay List** =================================
// ===============================================================================
/** Publishes user's preferred relay list (NIP-65) using NIP-07 extension. */
export const publishRelayListExt = async (relays: string[]) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

  assertPublished(await Promise.allSettled(pool.publish(DEFAULT_RELAYS, signedEvent)))

  // ✅ Save relays to localStorage after publish attempt
  try {
    localStorage.setItem("relays", JSON.stringify(relays));
    console.log("📦 Saved relay list to localStorage:", relays);
  } catch (err) {
    console.error("Failed to save relays to localStorage:", err);
  }
}


// ===============================================================================
// ================ **Publish DM Relay List (NIP17 kind 10050)** =================
// ===============================================================================
/** Publishes user's DM relay list (NIP-17 kind 10050) using NIP-07 extension. */
export const publishDmRelayListExt = async (relays: string[]) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const nostr = (window as any).nostr;
  if (!nostr) throw new Error("NIP-07 extension not available.");

  const pubkey = await nostr.getPublicKey();

  const unsignedEvent = {
    kind: 10050,
    content: "",
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    tags: relays.map(r => ["r", r]),
  };

  const signedEvent = await nostr.signEvent(unsignedEvent);

  assertPublished(await Promise.allSettled(pool.publish(DEFAULT_RELAYS, signedEvent)))
}


// ===============================================================================
// ====================== **Publish Media Server List** ==========================
// ===============================================================================
/** Publishes list of media servers using NIP-07 extension. */
export const publishServerListExt = async (servers: string[]) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

  assertPublished(await Promise.allSettled(pool.publish(DEFAULT_RELAYS, signedEvent)))

  // ✅ Save relays to localStorage after publish attempt
  try {
    localStorage.setItem("servers", JSON.stringify(servers));
    console.log("📦 Saved relay list to localStorage:", servers);
  } catch (err) {
    console.error("Failed to save relays to localStorage:", err);
  }
}

/** Uploads a file to a Blossom server using NIP-07 authentication. */
export const uploadBlossomExt = async (file: File) => {
  const servers = getServers();
  const blossomBaseUrl = servers[0];

  // Normalize URL: trim spaces + remove trailing slashes
  const base = blossomBaseUrl.trim().replace(/\/+$/, "");
  const blossomUrl = `${base}/upload`;

  if (!window.nostr) {
    showAlert("nos2x extension (NIP-07) not detected.", "warning");
    return;
  }

  if (!file) {
    showAlert("Please select a file first.", "warning");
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