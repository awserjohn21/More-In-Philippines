/**
 * Nostr challenge-response login: the one place the decode → derive → sign → POST sequence
 * lives.
 *
 * This block used to be copy-pasted in eight places (five per-role login pages plus three
 * per-role silent-reauth utils), which is how two defects survived in the client copy alone: it
 * signed a different event `kind` than every other caller, and its extension path posted the
 * *unsigned* event while sending the signature of the signed one. Both are structurally
 * impossible here — the kind is a module constant, and `LoginSigner.sign()` returns the event
 * that was actually signed, which is the event `performNostrLogin` posts.
 */

import type { AxiosInstance } from "axios";
import { bytesToHex } from "@noble/hashes/utils";
import { schnorr } from "@noble/curves/secp256k1";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { hexToBytes } from "nostr-tools/utils";

import api from "./apiClient";

/**
 * The event kind every login signs.
 *
 * The server (`global_auth::verify_signature`) re-serializes `[0, pubkey, created_at, kind,
 * tags, content]` and never asserts a kind value, so the old client/lawyer mismatch (22242 vs.
 * 42069) verified fine — but it meant the two paths were not actually interchangeable. One
 * constant, one kind.
 */
export const LOGIN_EVENT_KIND = 42069;

export interface UnsignedLoginEvent {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
  pubkey: string;
}

export interface SignedLoginEvent extends UnsignedLoginEvent {
  id: string;
  sig: string;
}

export type SignerType = "nsec" | "nip-07";

export interface LoginSigner {
  npub: string;
  pubkeyHex: string;
  signerType: SignerType;
  /**
   * Present only for `signerType: "nsec"`. Callers persist it for silent re-auth; an extension
   * signer has no key to hand over, which is why extension sessions can't silently re-auth.
   */
  nsec?: string;
  sign(unsigned: UnsignedLoginEvent): Promise<SignedLoginEvent>;
}

/** The pasted string wasn't a valid `nsec`. Distinct from a network or server failure. */
export class InvalidNsecError extends Error {
  constructor(message = "That doesn't look like a valid secret key (nsec).") {
    super(message);
    this.name = "InvalidNsecError";
  }
}

/** No NIP-07 provider on `window.nostr`. */
export class NoExtensionError extends Error {
  constructor(message = "No Nostr extension found. Please install and enable nos2x or Alby.") {
    super(message);
    this.name = "NoExtensionError";
  }
}

/** Derives a signer from a pasted nsec. Throws `InvalidNsecError` on anything unusable. */
export function signerFromNsec(nsec: string): LoginSigner {
  let decoded: ReturnType<typeof nip19.decode>;
  try {
    decoded = nip19.decode(nsec.trim());
  } catch {
    throw new InvalidNsecError();
  }

  if (decoded.type !== "nsec") {
    throw new InvalidNsecError();
  }

  const privKeyRaw = decoded.data;
  const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);
  const pubkeyHex = getPublicKey(privKeyRaw);

  return {
    npub: nip19.npubEncode(pubkeyHex),
    pubkeyHex,
    signerType: "nsec",
    nsec: nsec.trim(),
    async sign(unsigned) {
      const id = getEventHash(unsigned);
      const sig = bytesToHex(schnorr.sign(hexToBytes(id), privKeyHex));
      return { ...unsigned, id, sig };
    },
  };
}

/** Derives a signer from a NIP-07 browser extension. Throws `NoExtensionError` if absent. */
export async function signerFromExtension(): Promise<LoginSigner> {
  if (typeof window.nostr === "undefined") {
    throw new NoExtensionError();
  }

  const pubkeyHex = await window.nostr.getPublicKey();

  return {
    npub: nip19.npubEncode(pubkeyHex),
    pubkeyHex,
    signerType: "nip-07",
    async sign(unsigned) {
      // Return the extension's event verbatim, not the one we handed it. Extensions are free to
      // normalize `created_at` or append tags, and the signature covers *their* version — so
      // posting our copy alongside their signature would fail verification.
      return (await window.nostr!.signEvent(unsigned)) as SignedLoginEvent;
    },
  };
}

/** GET /api/login/challenge — the challenge is single-use and consumed by the verify call. */
export async function fetchLoginChallenge(
  npub: string,
  http: AxiosInstance = api
): Promise<string> {
  const resp = await http.get(`/api/login/challenge?npub=${encodeURIComponent(npub)}`);
  return resp.data.challenge;
}

// The signature covers the tags, so a Host that relays this event to another Host cannot make
// it pass there: the other Host compares this origin with its own.
export function buildLoginEvent(pubkeyHex: string, challenge: string): UnsignedLoginEvent {
  return {
    kind: LOGIN_EVENT_KIND,
    created_at: Math.floor(Date.now() / 1000),
    tags: [["server", window.location.origin]],
    content: challenge,
    pubkey: pubkeyHex,
  };
}

/** What a signup (and every login) posts to show the caller holds the key. */
export interface SignedChallenge {
  npub: string;
  signature: string;
  event: SignedLoginEvent;
}

/**
 * Fetches a challenge and signs it: the proof of the key that `/api/signup` and the login routes
 * both take. Single-use, so call it once per request and not ahead of time.
 */
export async function signChallenge(
  signer: LoginSigner,
  http: AxiosInstance = api
): Promise<SignedChallenge> {
  const challenge = await fetchLoginChallenge(signer.npub, http);
  const event = await signer.sign(buildLoginEvent(signer.pubkeyHex, challenge));
  return { npub: signer.npub, signature: event.sig, event };
}

/**
 * The signer for a key a page holds: its nsec when it has one, otherwise the NIP-07 extension
 * the account was made with (an extension key has no nsec to hand over).
 */
export async function signerForKey(nsec: string): Promise<LoginSigner> {
  return nsec ? signerFromNsec(nsec) : signerFromExtension();
}

/**
 * The whole flow: fetch a challenge, build the event, sign it, POST it. Returns the raw
 * response body — callers decide what shape to expect, since the unified and legacy endpoints
 * differ.
 *
 * `http` exists so silent re-auth can pass plain `axios` and stay out of `apiClient`'s 401
 * interceptor, which would otherwise try to refresh mid-login and recurse.
 *
 * `withCredentials` is required: these endpoints set the role's refresh cookie.
 */
export async function performNostrLogin<T = unknown>(opts: {
  signer: LoginSigner;
  endpoint: string;
  http?: AxiosInstance;
  /** Only after the user confirmed that a key with no account should become a client. */
  registerIfNew?: boolean;
}): Promise<T> {
  const { signer, endpoint, registerIfNew } = opts;
  const http = opts.http ?? api;

  const proof = await signChallenge(signer, http);

  const resp = await http.post(
    endpoint,
    {
      ...proof,
      ...(registerIfNew ? { register_if_new: true } : {}),
    },
    { withCredentials: true }
  );

  return resp.data as T;
}
