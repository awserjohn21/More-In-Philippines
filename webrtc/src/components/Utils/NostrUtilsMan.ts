import { SimplePool, nip19, getPublicKey, finalizeEvent } from "nostr-tools";
import axios from "axios";
import { showAlert } from "./AlertContext";
import { buildBlossomAuth, sha256Hex } from "./blossomAuth";
import { getNamespacedAccountInfo } from "./AuthContext";

import { useNostrState } from "../States/NostrStates";
import { DEFAULT_SERVERS, DEFAULT_RELAYS } from "./NostrUtilsGlobal";
import { rankRelays } from "./relayScoring";

const pool = new SimplePool();

const PRIMARY_SERVERS = useNostrState.getState().servers;
const BACKUP_SERVERS = JSON.parse(localStorage.getItem("servers") || "[]");

const serversToUse: string[] =
  PRIMARY_SERVERS && PRIMARY_SERVERS.length > 0
    ? PRIMARY_SERVERS
    : BACKUP_SERVERS.length > 0
      ? BACKUP_SERVERS
      : DEFAULT_SERVERS;

/** Gets the current relay list from state or localStorage, falling back to defaults. */
function getRelays(): string[] {
  const state = useNostrState.getState();
  const backup = JSON.parse(localStorage.getItem("relays") || "[]");

  if (state.relays.length > 0) return state.relays;
  if (backup.length > 0) return backup;
  return DEFAULT_RELAYS;
}

/** Throws if no relay in `results` accepted the publish. */
function assertPublished(results: PromiseSettledResult<string>[]) {
  if (!results.some((r) => r.status === "fulfilled")) {
    throw new Error("Failed to publish event to any relay");
  }
}

// ===============================================================================
// ============= ** Publish Metadata Manually using nsec ** ======================
// ===============================================================================
export interface PublishMetadataOptions {
  displayName: string;
  bio?: string;
  lnUrl?: string;
  profilePicture?: string;
  banner?: string;
  address?: string;
  geohash?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  label?: any;
  country?: string;
  registryWebsite?: string;
  specialization?: string[];
}

export const publishMetadata = async (nsec: string, options: PublishMetadataOptions) => {
  const { displayName, bio, lnUrl, profilePicture, banner, address, geohash, label, country, registryWebsite, specialization } = options;
  console.log(typeof nsec);

  const metadata = {
    displayName: displayName,
    display_name: displayName,
    about: bio,
    lud16: lnUrl,
    picture: profilePicture,
    banner: banner,
    address: address ?? undefined,
    geohash: geohash ?? undefined,
    label: label ?? undefined,
    country: country ?? undefined,
    registryWebsite: registryWebsite ?? undefined,
    specialization: specialization ?? undefined
  }

  if (!nsec) throw new Error("No private key found in localStorage")

  const { type, data } = nip19.decode(nsec);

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

  const signedEvent = finalizeEvent(event, data);

  console.log("Metadata Published");
  assertPublished(await Promise.allSettled(pool.publish(await rankRelays(pool, getRelays()), signedEvent)))
};


// NOTE: `publishBadge` (client-side kind-10777 signing/publish) was removed
// 2026-07-27. It had zero remaining callers once the C2 fix (removing the
// pre-approval publish from accountCreation.tsx / faceVerification.tsx) landed —
// badge publishing is now server-side only, from the approve_lawyer chokepoint
// (services::nostr_badge::publish_lawyer_badge).
// ===============================================================================
// ==================  ** Publish Badge to confirm is lawyer ** ==================
// ===============================================================================
/** Signs and publishes a badge event using a private key. */
export const publishBadge = async (seckey: string, badge: any) => {
  // const RELAYS: string[] = useNostrState.getState().relays;

  const { type, data: sk } = nip19.decode(seckey);
  if (type !== "nsec") {
    throw new Error("Not a valid nsec key");
  }

  const signedEvent = finalizeEvent(badge, sk);

  assertPublished(await Promise.allSettled(pool.publish(await rankRelays(pool, getRelays()), signedEvent)))

}

// ===============================================================================
// ======== ** Publish Profile Badges (NIP-58 kind 30008), lawyer-signed ** ======
// ===============================================================================
// NOT the same shape as `publishBadge` above, and not a reopening of the C1 hole
// that function's deletion closed. C1 was the server building a ready-to-sign
// attestation-of-role and handing it to the client to sign on the server's
// behalf. This is the opposite: the lawyer signs a self-authored acceptance
// event referencing coordinates the server already published independently
// (services::nostr_badge, Host-signed, kind 30009 definition + kind 8 award) —
// the client supplies no attested content of its own, it only chooses to
// broadcast that it accepts an award that already exists. Kind 30008 is
// addressable (`d = "profile_badges"`), so republishing is always safe.
/** Coordinate + optional award event id for one accepted badge. */
export interface AcceptedBadge {
  coordinate: string; // "<kind>:<host pubkey hex>:<d-identifier>", e.g. a kind-30009 definition
  awardEventId?: string | null;
}

/**
 * Signs and publishes a NIP-58 Profile Badges event (kind 30008) as the
 * currently logged-in lawyer. Supports both signer types (browser extension /
 * NIP-07, and in-memory nsec) — mirrors the dual-path dispatch already used
 * for lawyer-signed calendar events in Admin/Calendar/NostrCalendar.tsx, since
 * this feature is lawyer-only and a raw-nsec-only signer would silently break
 * for anyone using a NIP-07 extension.
 */
export const publishProfileBadges = async (badges: AcceptedBadge[]) => {
  const accountInfo = getNamespacedAccountInfo("lawyer");
  const signerType = accountInfo.signerType;

  const badgeTags = badges.flatMap(({ coordinate, awardEventId }) =>
    awardEventId ? [["a", coordinate], ["e", awardEventId]] : [["a", coordinate]]
  );

  const unsigned = {
    kind: 30008,
    created_at: Math.floor(Date.now() / 1000),
    tags: [["d", "profile_badges"], ...badgeTags],
    content: "",
  };

  let signedEvent;
  if (signerType === "nip-07") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nostrExtension = (window as any).nostr;
    if (!nostrExtension || typeof nostrExtension.signEvent !== "function") {
      throw new Error("Nostr extension not found or does not support signEvent");
    }
    const pubkey: string = await nostrExtension.getPublicKey();
    signedEvent = await nostrExtension.signEvent({ ...unsigned, pubkey });
  } else if (signerType === "nsec" && typeof accountInfo.nsec === "string") {
    const { type, data } = nip19.decode(accountInfo.nsec);
    if (type !== "nsec") throw new Error("Invalid nsec key format");
    signedEvent = finalizeEvent(unsigned, data as Uint8Array);
  } else {
    throw new Error("No Nostr signer available for this lawyer session");
  }

  console.log("Profile Badges Published");
  assertPublished(await Promise.allSettled(pool.publish(await rankRelays(pool, getRelays()), signedEvent)))
};

// ===============================================================================
// ========= ** Publish Relay List (NIP65) Manually using nsec ** ================
// ===============================================================================
/** Publishes a relay list (kind 10002) manually using a private key. */
export const publishRelayList = async (nsec: string, relays: string[]) => {

  const { type, data } = nip19.decode(nsec);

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

  const signedEvent = finalizeEvent(event, data);

  console.log("Relay List Published");
  assertPublished(await Promise.allSettled(pool.publish(await rankRelays(pool, getRelays()), signedEvent)))
};

// ===============================================================================
// =========== ** Publish Server List Manually using nsec ** =====================
// ===============================================================================
// ===============================================================================
// ====== ** Publish DM Relay List (NIP17 kind 10050) Manually using nsec ** =====
// ===============================================================================
/** Publishes a DM relay list (kind 10050) manually using a private key. */
export const publishDmRelayList = async (nsec: string, relays: string[]) => {

  const { type, data } = nip19.decode(nsec);

  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }

  const pubkey = getPublicKey(data);

  const event = {
    kind: 10050,
    created_at: Math.floor(Date.now() / 1000),
    tags: relays.map(r => ["r", r]),
    content: "",
    pubkey: pubkey,
  };

  const signedEvent = finalizeEvent(event, data);

  console.log("DM Relay List Published");
  assertPublished(await Promise.allSettled(pool.publish(await rankRelays(pool, getRelays()), signedEvent)))
};

/** Publishes a media server list (kind 10063) manually using a private key. */
export const publishServerList = async (nsec: string, servers: string[]) => {

  const { type, data } = nip19.decode(nsec);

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

  const signedEvent = finalizeEvent(event, data);

  console.log("Server List Published");
  assertPublished(await Promise.allSettled(pool.publish(await rankRelays(pool, getRelays()), signedEvent)))
};

/** Uploads a file to a Blossom server manually using a private key. */
export const uploadBlossom = async (file: File, nsec: string) => {
  const blossomBaseUrl = serversToUse[0];

  const base = blossomBaseUrl.trim().replace(/\/+$/, "");
  const blossomUrl = `${base}/upload`;

  const { type, data } = nip19.decode(nsec);

  if (!file) {
    showAlert("Please select a file first.", "warning");
    return;
  }

  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }

  try {
    // Convert file to bytes
    const fileBytes = new Uint8Array(await file.arrayBuffer());

    // Compute SHA-256 hash
    const shaHex = sha256Hex(fileBytes);

    // Get Nostr pubkey via nsec
    const pubkey = getPublicKey(data);

    const authHeader = await buildBlossomAuth("upload", shaHex, blossomUrl, pubkey, (draft) =>
      finalizeEvent(draft, data),
    );

    // Upload to Blossom
    const response = await axios.put(blossomUrl, file, {
      headers: {
        "Content-Type": file.type || "application/octet-stream",
        Authorization: `Nostr ${authHeader}`,
      },
      maxBodyLength: Infinity,
    });

    return response.data.url
  } catch (error) {
    console.error("Blossm Upload Error", error);
    throw error
  }
}