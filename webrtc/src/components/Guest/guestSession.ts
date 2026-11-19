// Where the browser remembers that this tab came in through a lawyer's shared guest link, and how
// a guest is signed back in after a reload or fully signed out on leaving. If it is lost, a refresh
// drops the guest out of the room, or a guest who left stays signed in as a "client".
// This runs when a guest joins, reloads the room page, or leaves the call.

import { generateSecretKey, nip19 } from "nostr-tools";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import api from "../Utils/apiClient";
import { buildLoginEvent, fetchLoginChallenge, signerFromNsec } from "../Utils/nostrLogin";
import { useTokenState } from "../States/AuthStates";
import { clearNamespacedAccountInfo, getNamespacedAccountInfo, setNamespacedAccountInfo } from "../Utils/AuthContext";
import { writeStoredUserName } from "../Utils/SessionUserName";

/** Marks this browser's session as a guest one, holding the room id, for the renew ping in the room. */
export const GUEST_SESSION_KEY = "moreinlaw.guestSession";
/** The link token, kept per tab so a reload can come back without the lawyer's link. */
export const GUEST_LINK_KEY = "moreinlaw.guestLink";
export const GUEST_NAME_KEY = "moreinlaw.guestName";

export interface RedeemResponse {
  token: string;
  room_id: number;
  npub: string;
  display_name: string;
}

const read = (key: string): string | null => {
  try { return sessionStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string) => {
  try { sessionStorage.setItem(key, value); } catch { /* best effort: a reload then asks for the link again */ }
};
const remove = (key: string) => {
  try { sessionStorage.removeItem(key); } catch { /* best effort */ }
};

const keySlot = (token: string) =>
  `moreinlaw.guestKey.${bytesToHex(sha256(new TextEncoder().encode(token))).slice(0, 16)}`;

// Kept per link, so a guest who closed the tab by accident can rejoin with the same key; the key
// never leaves this browser and belongs to no profile.
export function guestKeyFor(token: string): string {
  const slot = keySlot(token);
  let nsec: string | null = null;
  try { nsec = localStorage.getItem(slot); } catch { /* storage blocked: a fresh key each time */ }
  if (!nsec) {
    nsec = nip19.nsecEncode(generateSecretKey());
    try { localStorage.setItem(slot, nsec); } catch { /* see above */ }
  }
  return nsec;
}

/** Drops the link's stored key, so opening the link again makes a new guest who knocks again. */
export function forgetGuestKey(token: string): void {
  try { localStorage.removeItem(keySlot(token)); } catch { /* best effort */ }
}

export const isGuestVisit = (): boolean => read(GUEST_SESSION_KEY) !== null;

export const rememberGuestLink = (token: string): void => write(GUEST_LINK_KEY, token);

export async function redeemGuestLink(token: string, displayName: string): Promise<RedeemResponse> {
  const signer = signerFromNsec(guestKeyFor(token));
  const challenge = await fetchLoginChallenge(signer.npub);
  const signed = await signer.sign(buildLoginEvent(signer.pubkeyHex, challenge));
  const { data } = await api.post<RedeemResponse>("/api/guest/redeem", {
    token,
    display_name: displayName,
    login: { npub: signer.npub, signature: signed.sig, event: signed },
  });
  const state = useTokenState.getState();
  state.setAuthContext("client");
  state.setAccessToken(data.token);
  // Room chat signs with the session's key, as after a pasted-nsec login. Without this a guest's
  // chat reads "unavailable". The throwaway key still never leaves this browser.
  setNamespacedAccountInfo("client", { pubkey: signer.pubkeyHex, signerType: "nsec", nsec: signer.nsec });
  writeStoredUserName(String(data.room_id), data.display_name);
  write(GUEST_SESSION_KEY, String(data.room_id));
  write(GUEST_LINK_KEY, token);
  write(GUEST_NAME_KEY, displayName);
  return data;
}

/**
 * Signs a guest back in after a reload, from the link this tab remembered. The access token lives
 * only in memory and guests get no refresh cookie, so without this a refresh drops them. Never
 * asks for a fresh key: a lapsed guest must knock again on purpose, not silently.
 */
// The server keeps one login challenge per key, so two sign-ins racing (the room page and its
// renew hook after a reload, or React running an effect twice) overwrite each other's challenge
// and both fail, dropping the guest out of the room. Callers share one attempt instead.
let resuming: Promise<boolean> | null = null;

export function resumeGuest(): Promise<boolean> {
  const token = read(GUEST_LINK_KEY);
  if (!token) return Promise.resolve(false);
  if (useTokenState.getState().accessToken) return Promise.resolve(true);
  resuming ??= redeemGuestLink(token, read(GUEST_NAME_KEY) ?? "")
    .then(() => true, () => false)
    .finally(() => { resuming = null; });
  return resuming;
}

// setNamespacedAccountInfo also writes an un-namespaced "accountInfo" copy, and readers fall back to
// it, so clearing only the "client" slot left the guest's key behind as a signed-in client. Only a
// copy that is this guest's goes: it may now belong to a lawyer signed in on the same browser.
function clearLegacyCopyOf(guestPubkey: unknown): void {
  if (typeof guestPubkey !== "string") return;
  try {
    const legacy = JSON.parse(localStorage.getItem("accountInfo") ?? "null");
    if (legacy?.pubkey === guestPubkey) localStorage.removeItem("accountInfo");
  } catch { /* unreadable copy: nothing of the guest's to clear */ }
}

/**
 * The guest leaves for good: the server ends their visit, and nothing of it stays in this browser,
 * including the throwaway "client" account. A plain reload is not a leave and never calls this.
 */
export async function endGuestVisit(): Promise<void> {
  const token = read(GUEST_LINK_KEY);
  const state = useTokenState.getState();
  if (state.accessToken) {
    try { await api.post("/api/guest/leave"); } catch { /* the server's 10-minute window closes it anyway */ }
  }
  const guestPubkey = getNamespacedAccountInfo("client").pubkey;
  state.clearAccessToken();
  state.setAuthContext(null);
  clearNamespacedAccountInfo("client");
  clearLegacyCopyOf(guestPubkey);
  remove(GUEST_SESSION_KEY);
  remove(GUEST_LINK_KEY);
  remove(GUEST_NAME_KEY);
  if (token) forgetGuestKey(token);
}
