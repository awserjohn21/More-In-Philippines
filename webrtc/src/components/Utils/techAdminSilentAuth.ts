import axios from "axios";
import { bytesToHex } from "@noble/hashes/utils";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import { hexToBytes } from "nostr-tools/utils";
import { API_URL } from "../../config/api";
import { getNamespacedAccountInfo } from "./AuthContext";

// Prevents StrictMode double-invoke from racing two challenge requests against the same npub.
let inProgress = false;

/**
 * Silently re-authenticates the tech admin using the nsec stored in localStorage.
 * Mirrors `silentSuperAdminLogin` — see that file for the rationale (plain axios so a
 * 401 from verify_tech_admin doesn't trigger the global refresh loop).
 */
export async function silentTechAdminLogin(): Promise<
  { token: string; npub: string; approval_status: string } | null
> {
  if (inProgress) return null;
  inProgress = true;

  try {
    const info = getNamespacedAccountInfo("tech_admin");
    const nsec = info?.nsec as string | undefined;
    if (!nsec) return null;

    const decoded = nip19.decode(nsec);
    if (decoded.type !== "nsec") return null;

    const privKeyRaw = decoded.data;
    const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw as Uint8Array);
    const pubkeyHex = getPublicKey(privKeyRaw as Uint8Array);
    const npub = nip19.npubEncode(pubkeyHex);

    const challengeResp = await axios.get(`${API_URL}/api/login/challenge?npub=${npub}`);
    if (!challengeResp.data?.challenge) return null;

    const eventToSign = {
      kind: 42069,
      created_at: Math.floor(Date.now() / 1000),
      tags: [] as string[][],
      content: challengeResp.data.challenge,
      pubkey: pubkeyHex,
    };

    const eventId = getEventHash(eventToSign);
    const signatureBytes = await schnorr.sign(hexToBytes(eventId), privKeyHex);
    const signatureHex = bytesToHex(signatureBytes);

    const verifyResp = await axios.post(
      `${API_URL}/api/login/verify_tech_admin`,
      { npub, signature: signatureHex, event: { ...eventToSign, id: eventId, sig: signatureHex } },
      { withCredentials: true }
    );

    if (verifyResp.data.status !== "ok" || !verifyResp.data.token) return null;
    return {
      token: verifyResp.data.token,
      npub: verifyResp.data.npub,
      approval_status: verifyResp.data.approval_status,
    };
  } catch (err) {
    console.error("[techAdminSilentAuth] failed:", err);
    return null;
  } finally {
    inProgress = false;
  }
}
