/**
 * Silent re-authentication for the Host personas, using the nsec kept in localStorage.
 *
 * These roles can't use `POST /api/login/refresh` yet (it only accepts `X-Auth-Context` of
 * `lawyer` or `client`), so when their access token expires `ProtectedRoute` re-runs a full
 * challenge-response in the background instead of bouncing them to a login page. Replaces
 * byte-identical files that differed only in the role string and endpoint. (Originally three
 * personas -- Tech Admin was removed in issue #272 / AD-100.)
 *
 * Two properties worth preserving:
 *
 * * **Plain `axios`, not `apiClient`.** A 401 from the verify call must not hit `apiClient`'s
 *   response interceptor, which would fire a refresh and recurse.
 * * **The per-role legacy endpoints, not `/verify_unified`.** A re-auth already knows its role
 *   from `getActiveAuthContext()`, so there is nothing for role resolution to do — and the
 *   unified endpoint could silently *change* the session's role mid-flight if the account's
 *   flags changed, which is not something a background token refresh should ever do.
 */

import axios from "axios";

import { API_URL } from "../../config/api";
import { getNamespacedAccountInfo } from "./AuthContext";
import { performNostrLogin, signerFromNsec } from "./nostrLogin";

export type SilentRole = "super_admin" | "paralegal";

const ENDPOINTS: Record<SilentRole, string> = {
  super_admin: "/api/login/verify_super_admin",
  paralegal: "/api/login/verify_paralegal",
};

/**
 * Guards against StrictMode's double-invoke racing two challenge requests for the same npub —
 * the server keeps one challenge per npub, so the second request would overwrite the first and
 * both would fail.
 *
 * Keyed by role rather than a single module-level boolean: the separate per-role files this
 * module replaced each had their own flag, so the guard was per-role by accident. A shared
 * boolean would be a regression, blocking a legitimate concurrent re-auth for a different
 * persona.
 */
const inProgress = new Set<SilentRole>();

export interface SilentLoginResult {
  token: string;
  npub: string;
  approval_status: string;
}

export async function silentLogin(role: SilentRole): Promise<SilentLoginResult | null> {
  if (inProgress.has(role)) return null;
  inProgress.add(role);

  try {
    const nsec = getNamespacedAccountInfo(role)?.nsec as string | undefined;
    // No stored key — an extension-signed session, or a fresh browser. Not an error.
    if (!nsec) return null;

    const signer = signerFromNsec(nsec);

    const data = await performNostrLogin<{
      status?: string;
      token?: string;
      npub?: string;
      approval_status?: string;
    }>({
      signer,
      endpoint: `${API_URL}${ENDPOINTS[role]}`,
      http: axios,
    });

    if (data.status !== "ok" || !data.token) return null;

    return {
      token: data.token,
      npub: data.npub ?? signer.npub,
      approval_status: data.approval_status ?? "approved",
    };
  } catch (err) {
    console.error(`[silentReauth] ${role} re-auth failed:`, err);
    return null;
  } finally {
    inProgress.delete(role);
  }
}
