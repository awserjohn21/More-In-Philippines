import { nip19, getPublicKey, finalizeEvent } from "nostr-tools";
import { buildBlossomAuth, sha256Hex } from "./blossomAuth";
import { getNominatedServer } from "./NostrUtilsGlobal";
import { CHAT_BLOSSOM_URL } from "../../config/api";

/**
 * Blossom client for already-encrypted chat attachment blobs (AD-101 M2/M8). The low-level
 * primitives (`uploadEncryptedBlob`, `mirrorEncryptedBlob`, `fetchEncryptedBlob`) always target
 * whatever server they're explicitly given -- `uploadAttachmentBlob` is the one function that
 * decides *which* server that is, consulting `getNominatedServer()` (M8's user-configured
 * Blossom server, reusing `Servers.tsx`'s existing kind-10063 list) rather than defaulting to
 * `CHAT_BLOSSOM_URL` unconditionally.
 *
 * MLS chat requires an nsec-based login (no NIP-07 signer), so unlike `NostrUtilsMan`/
 * `NostrUtilsExt`'s generic upload helpers, these only take an nsec.
 */

function decodeNsec(nsec: string): Uint8Array {
  const { type, data } = nip19.decode(nsec);
  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }
  return data;
}

/**
 * Extracts the ciphertext content-address hash from a Blossom blob URL
 * (`{server}/media/{sha256}`) -- this is a different value from the `imeta` tag's own `x` field
 * (the plaintext hash), and is what the server's BUD-11 `x` check on `GET`/`restore` actually
 * validates against, and what the recovery panel (`useConversationAttachments`) joins the
 * server's `blobs` status rows against. Moved here from `AttachmentBubble.tsx` so both the bubble
 * and the panel share one definition of the URL<->hash mapping.
 */
export function ciphertextHashFromUrl(url: string): string {
  const segments = url.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? "";
}

/**
 * An HTTP failure from our own Blossom endpoints, carrying the response's machine-readable
 * `code` (this repo's mandated `{error, code, details}` shape -- see M5) so callers can branch
 * on *why* a request failed, not just that it did. `AttachmentBubble.tsx` uses this to tell
 * `ATTACHMENT_WITHDRAWN` (show a self-service Restore button) apart from every other failure
 * (show a plain, non-actionable error).
 */
export class BlossomHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "BlossomHttpError";
  }
}

async function throwBlossomHttpError(response: Response, fallbackMessage: string): Promise<never> {
  let code: string | undefined;
  let message = fallbackMessage;
  try {
    const body = (await response.json()) as { error?: string; code?: string };
    code = body.code;
    message = body.error ?? fallbackMessage;
  } catch {
    // Non-JSON error body (e.g. a proxy/5xx page) -- fall back to the generic message.
  }
  throw new BlossomHttpError(message, response.status, code);
}

/**
 * BUD-06 preflight (`HEAD /media/upload`): asks the server whether it would accept an upload of
 * this size before any bytes are sent, so an oversized file fails fast rather than after pushing
 * it. `message`, when present, comes from the server's `X-Reason` header.
 */
export async function preflightUpload(
  server: string,
  sizeBytes: number,
): Promise<{ ok: boolean; message?: string }> {
  const base = server.trim().replace(/\/+$/, "");

  const response = await fetch(`${base}/media/upload`, {
    method: "HEAD",
    headers: {
      "X-Content-Length": sizeBytes.toString(),
      "X-Content-Type": "application/octet-stream",
    },
  });

  return { ok: response.ok, message: response.headers.get("X-Reason") ?? undefined };
}

/**
 * Uploads an already-encrypted attachment blob to `server` (BUD-02 `PUT /media/upload`).
 * Returns the server's reported blob URL. `bytes` must already be MIP-04 ciphertext -- encrypt
 * client-side (AD-101 M1) before calling this, never upload plaintext.
 *
 * `peerPubkeyHex` is the chat conversation's other participant -- carried as a signed `p` tag
 * on the auth event so our own Blossom server (M5) can record which conversation this blob
 * belongs to and scope its `GET` accordingly. Required, not optional: without it the server
 * has no way to know who besides the uploader may ever fetch this blob back.
 */
export async function uploadEncryptedBlob(
  bytes: Uint8Array,
  server: string,
  nsec: string,
  peerPubkeyHex: string,
): Promise<string> {
  const base = server.trim().replace(/\/+$/, "");
  const sk = decodeNsec(nsec);
  const pubkey = getPublicKey(sk);
  const shaHex = sha256Hex(bytes);

  const authHeader = await buildBlossomAuth(
    "upload",
    shaHex,
    base,
    pubkey,
    (draft) => finalizeEvent(draft, sk),
    [["p", peerPubkeyHex]],
  );

  const response = await fetch(`${base}/media/upload`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      Authorization: `Nostr ${authHeader}`,
    },
    body: bytes,
  });

  if (!response.ok) {
    throw new Error(`Blossom upload failed: ${response.status} ${response.statusText}`);
  }

  const body = (await response.json()) as { url: string };
  return body.url;
}

/**
 * Asks our own Blossom server to pull-mirror a blob from `sourceUrl` (BUD-04, AD-101 M8) --
 * used when the sender has a user-nominated server configured: the blob is uploaded there
 * directly (a separate `uploadEncryptedBlob` call against the nominated server), then this
 * function tells *our* server to fetch its own copy so retention/recovery/access-control apply
 * uniformly regardless of which server the sender picked.
 *
 * `ourServer` is always `CHAT_BLOSSOM_URL`, never the nominated server -- the auth event here
 * targets our own `/media/mirror` route, reusing the same `t=upload` verb our direct-upload
 * flow already uses (mirroring is "upload the bytes at this URL" from our server's point of
 * view). Returns our server's own canonical URL for the mirrored blob -- callers should put
 * *this* URL in the `imeta` tag, not the nominated server's, so a recipient never has to reach
 * the nominated server directly (see the plan's threat model: we proxy blob delivery, we don't
 * hand out third-party URLs).
 */
export async function mirrorEncryptedBlob(
  sourceUrl: string,
  ciphertextShaHex: string,
  ourServer: string,
  nsec: string,
  peerPubkeyHex: string,
): Promise<{ url: string; sha256: string }> {
  const base = ourServer.trim().replace(/\/+$/, "");
  const sk = decodeNsec(nsec);
  const pubkey = getPublicKey(sk);

  const authHeader = await buildBlossomAuth(
    "upload",
    ciphertextShaHex,
    base,
    pubkey,
    (draft) => finalizeEvent(draft, sk),
    [["p", peerPubkeyHex]],
  );

  const response = await fetch(`${base}/media/mirror`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Nostr ${authHeader}`,
    },
    body: JSON.stringify({ url: sourceUrl }),
  });

  if (!response.ok) {
    throw new Error(`Blossom mirror failed: ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as { url: string; sha256: string };
}

const MIRROR_MAX_ATTEMPTS = 4;
const MIRROR_RETRY_BASE_MS = 3_000;

/**
 * Retries `mirrorEncryptedBlob` with exponential backoff, fire-and-forget from the caller's
 * point of view (AD-101 M8's "never block message send on the mirror" -- the message has
 * already been sent by the time this is called, referencing our own predicted URL; this just
 * makes that URL actually resolve). Logs and gives up silently after `MIRROR_MAX_ATTEMPTS` --
 * a session-lifetime retry, not a persisted one, so a reload before it succeeds drops it; the
 * next message in the same conversation (or a manual resend) is the practical recovery path for
 * v1. Errors here must never surface as a send failure to the user.
 */
async function mirrorWithRetry(
  sourceUrl: string,
  ciphertextShaHex: string,
  nsec: string,
  peerPubkeyHex: string,
  attempt = 1,
): Promise<void> {
  try {
    const result = await mirrorEncryptedBlob(sourceUrl, ciphertextShaHex, CHAT_BLOSSOM_URL, nsec, peerPubkeyHex);
    console.info(`[blossom] mirror landed in our storage on attempt ${attempt}: ${result.url}`);
  } catch (e) {
    if (attempt >= MIRROR_MAX_ATTEMPTS) {
      console.error(`[blossom] mirror of ${sourceUrl} failed after ${attempt} attempts`, e);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, MIRROR_RETRY_BASE_MS * 2 ** (attempt - 1)));
    return mirrorWithRetry(sourceUrl, ciphertextShaHex, nsec, peerPubkeyHex, attempt + 1);
  }
}

/**
 * Uploads an encrypted attachment for sending (AD-101 M8's send path), choosing the target
 * server and handling the nominated-server/mirror/fallback dance so callers (`AttachmentPicker`)
 * don't have to know any of this happened:
 *
 * - No nominated server configured -> uploads straight to `CHAT_BLOSSOM_URL`, exactly like M2.
 * - Nominated server configured -> uploads there first. If that upload itself fails, falls back
 *   to `CHAT_BLOSSOM_URL` automatically (the plan's explicit AC: a bad nominated server must
 *   never block the user). If it succeeds, kicks off a backgrounded, retried mirror into our own
 *   storage and returns **our own** predicted URL immediately -- content-addressed, so it's
 *   knowable without waiting for the mirror to land. The message referencing this URL is free to
 *   send right away; if a recipient requests it before the mirror finishes, `GET` 404s until it
 *   does (the plan's documented, currently-unresolved "still arriving" window -- M4's
 *   `AttachmentBubble` does not yet special-case this, see M8's ticket notes).
 */
export async function uploadAttachmentBlob(
  ciphertext: Uint8Array,
  ciphertextShaHex: string,
  nsec: string,
  peerPubkeyHex: string,
): Promise<string> {
  const nominated = getNominatedServer();
  if (!nominated) {
    console.info(`[blossom] no nominated server configured -- uploading directly to our own server (${CHAT_BLOSSOM_URL})`);
    return uploadEncryptedBlob(ciphertext, CHAT_BLOSSOM_URL, nsec, peerPubkeyHex);
  }

  console.info(`[blossom] nominated server configured (${nominated}) -- uploading there first`);
  let nominatedUrl: string;
  try {
    nominatedUrl = await uploadEncryptedBlob(ciphertext, nominated, nsec, peerPubkeyHex);
    console.info(`[blossom] upload to nominated server succeeded: ${nominatedUrl}`);
  } catch (e) {
    console.warn(`[blossom] upload to nominated server ${nominated} failed, falling back to default`, e);
    return uploadEncryptedBlob(ciphertext, CHAT_BLOSSOM_URL, nsec, peerPubkeyHex);
  }

  const ourUrl = `${CHAT_BLOSSOM_URL.replace(/\/+$/, "")}/media/${ciphertextShaHex}`;
  console.info(`[blossom] kicking off background mirror: ${nominatedUrl} -> our storage (${ourUrl})`);
  void mirrorWithRetry(nominatedUrl, ciphertextShaHex, nsec, peerPubkeyHex);
  return ourUrl;
}

/**
 * Fetches an encrypted attachment blob from `url` and verifies it against `shaHex` (the
 * ciphertext's sha256, from the message's `imeta` tag) before returning -- content addressing
 * means a wrong or hostile server can withhold bytes but never substitute them, so this check
 * catches corruption/tampering before a wasted decryption attempt.
 *
 * Uses `fetch` into an in-memory buffer, never `<img src>` -- browsers do not attach custom
 * headers to image/video requests, which is exactly the bug block/buzz hit (their issue #3241).
 * Trying the `imeta` URL first and falling back to our own server on failure is the caller's
 * job (M4's `AttachmentBubble`), not this function's -- this is a single-URL primitive.
 */
export async function fetchEncryptedBlob(
  url: string,
  server: string,
  shaHex: string,
  nsec: string,
): Promise<Uint8Array> {
  const sk = decodeNsec(nsec);
  const pubkey = getPublicKey(sk);

  const authHeader = await buildBlossomAuth("get", shaHex, server, pubkey, (draft) =>
    finalizeEvent(draft, sk),
  );

  const response = await fetch(url, {
    headers: {
      Authorization: `Nostr ${authHeader}`,
    },
  });

  if (!response.ok) {
    return throwBlossomHttpError(response, `Blossom fetch failed: ${response.status} ${response.statusText}`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const actualShaHex = sha256Hex(bytes);

  if (actualShaHex !== shaHex) {
    throw new Error("Blossom fetch returned bytes that don't match the expected hash");
  }

  return bytes;
}

/**
 * `POST /media/{sha256}/restore` -- self-service restoration of a lifecycle-withdrawn attachment
 * (AD-101 Phase 6/M5). Uses a dedicated `t=restore` auth event, not `t=get`, so a `GET` token
 * can't be replayed here. Idempotent server-side; callers should re-run `fetchEncryptedBlob`
 * after this resolves to actually load the now-available blob.
 */
export async function restoreAttachment(shaHex: string, server: string, nsec: string): Promise<void> {
  const base = server.trim().replace(/\/+$/, "");
  const sk = decodeNsec(nsec);
  const pubkey = getPublicKey(sk);

  const authHeader = await buildBlossomAuth("restore", shaHex, base, pubkey, (draft) => finalizeEvent(draft, sk));

  const response = await fetch(`${base}/media/${shaHex}/restore`, {
    method: "POST",
    headers: {
      Authorization: `Nostr ${authHeader}`,
    },
  });

  if (!response.ok) {
    return throwBlossomHttpError(response, `Blossom restore failed: ${response.status} ${response.statusText}`);
  }
}