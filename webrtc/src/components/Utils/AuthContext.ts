import { jwtDecode } from "jwt-decode";
import { clearCachedFix } from "./useGeolocation";

// `super_admin` here is the browser's own context key, not a display label -- the product/UI term is
// "Host" (see CLAUDE.md, the Host Dashboard, and `__tests__/hostdashboard/`). The server is renaming
// the stored/minted VALUE to "host" (finished in stage C: `normalizeWireRole` below maps what it sends onto this
// key), but this union member, the derived localStorage key below, the `refresh_token_super_admin`
// cookie name and the `/api/superadmin/*` and `/superadmin/*` path prefixes are deliberately NOT part
// of that rename. Renaming this union member (or `ACCOUNT_INFO_KEYS.super_admin` below) would
// silently orphan the `accountInfo.super_admin` key already sitting in every logged-in Host's
// browser localStorage -- a rename here is a data migration, not a find-and-replace. See
// webrtc/docs/Change-Code-docs.md ("Super Admin vs Host") for the full boundary list and why
// the (cosmetic) identifier rename is a separate, still-deferred change.
export type AuthContextRole = "client" | "lawyer" | "super_admin" | "paralegal";

/**
 * The server renamed the Host's role from "super_admin" to "host" in three stages (see
 * `structs/roles.rs` on the backend and migrations 081, 083 and 088). The browser-side context keys above are frozen --
 * they name localStorage entries already sitting in every logged-in Host's browser -- so the browser
 * normalises a role it RECEIVES to the key it already uses. Apply it wherever a role is read out of a
 * server response (login body, `/api/verify_bearer`); never to the keys themselves.
 *
 * Permanent, not transitional: the browser's context key stays "super_admin" (it names localStorage entries
 * and the refresh cookie), so this is the translation layer between the wire value and that key.
 */
export const normalizeWireRole = (role: string): string => (role === "host" ? "super_admin" : role);

const ACTIVE_CONTEXT_KEY = "auth.activeContext";
const ACCOUNT_INFO_KEYS: Record<AuthContextRole, string> = {
  client: "accountInfo.client",
  lawyer: "accountInfo.lawyer",
  super_admin: "accountInfo.super_admin",
  paralegal: "accountInfo.paralegal",
};

export const getAccountInfoKey = (role: AuthContextRole) => ACCOUNT_INFO_KEYS[role];

// One-time, idempotent migration for browsers that logged in before the Tech Admin role was
// removed (issue #272 / AD-100): their nsec-carrying account info sits under the now-orphaned
// `accountInfo.tech_admin` key, and their `auth.activeContext` may still say "tech_admin" --
// neither resolves to a valid AuthContextRole anymore, so `getActiveAuthContext()` below would
// return null and silently bounce them to login instead of letting silent re-auth recover them.
// Runs once per page load; a no-op after the first successful migration removes the old key.
(() => {
  const legacyKey = "accountInfo.tech_admin";
  const legacy = localStorage.getItem(legacyKey);
  if (legacy === null) return;

  if (localStorage.getItem(ACCOUNT_INFO_KEYS.paralegal) === null) {
    localStorage.setItem(ACCOUNT_INFO_KEYS.paralegal, legacy);
  }
  localStorage.removeItem(legacyKey);

  if (sessionStorage.getItem(ACTIVE_CONTEXT_KEY) === "tech_admin") {
    sessionStorage.setItem(ACTIVE_CONTEXT_KEY, "paralegal");
  }
})();

export const setActiveAuthContext = (role: AuthContextRole | null) => {
  if (!role) {
    sessionStorage.removeItem(ACTIVE_CONTEXT_KEY);
    return;
  }
  sessionStorage.setItem(ACTIVE_CONTEXT_KEY, role);
};

export const getActiveAuthContext = (): AuthContextRole | null => {
  const value = sessionStorage.getItem(ACTIVE_CONTEXT_KEY);
  if (
    value === "client" ||
    value === "lawyer" ||
    value === "super_admin" ||
    value === "paralegal"
  ) {
    return value;
  }
  return null;
};

export const setNamespacedAccountInfo = (role: AuthContextRole, accountInfo: unknown) => {
  localStorage.setItem(getAccountInfoKey(role), JSON.stringify(accountInfo));
  // Backward compatibility for components/tests still reading legacy key.
  localStorage.setItem("accountInfo", JSON.stringify(accountInfo));
};

export const getNamespacedAccountInfo = (role?: AuthContextRole | null): Record<string, unknown> => {
  const activeRole = role ?? getActiveAuthContext();

  if (activeRole) {
    const namespaced = localStorage.getItem(getAccountInfoKey(activeRole));
    if (namespaced) {
      try {
        return JSON.parse(namespaced);
      } catch {
        return {};
      }
    }
  }

  const legacy = localStorage.getItem("accountInfo");
  if (!legacy) return {};
  try {
    return JSON.parse(legacy);
  } catch {
    return {};
  }
};

export const clearNamespacedAccountInfo = (role: AuthContextRole) => {
  localStorage.removeItem(getAccountInfoKey(role));
  // The cached geolocation fix is not account info, so nothing else would remove it — but it
  // is the viewer's own location, and leaving it readable to whoever signs in next on a
  // shared browser is exactly the leak this clears.
  clearCachedFix();
};

/**
 * Reads `user_id` out of the access token's payload, unverified — this is a UI convenience
 * (e.g. "is this calendar row mine?") never a security check, matching the rest of the app's
 * "frontend gating is a routing hint only" stance. The JWT payload is already fully visible to
 * the browser that holds it; decoding it client-side reveals nothing the user doesn't already
 * have. Returns null for a missing/malformed token rather than throwing.
 */
export const getCurrentUserId = (accessToken: string | null): number | null => {
  if (!accessToken) return null;
  try {
    const claims = jwtDecode<{ user_id?: number }>(accessToken);
    return typeof claims.user_id === "number" ? claims.user_id : null;
  } catch {
    return null;
  }
};

const PENDING_LAWYER_SIGNUP_KEY = "auth.pendingLawyerSignupKey";

/**
 * Bridges a login attempt with an unregistered Nostr key into the signup flow, so
 * accountCreation.tsx can reuse the key the user just proved ownership of instead of
 * minting a new one. Deliberately separate from `accountInfo.<role>` (which persists
 * for the lifetime of an actual logged-in session) and session-scoped rather than
 * persistent, so a stale "unregistered key" bridge can never be mistaken for, or
 * clobber, an unrelated logged-in session's credentials later in the same browser.
 */
export const setPendingLawyerSignupKey = (accountInfo: unknown) => {
  sessionStorage.setItem(PENDING_LAWYER_SIGNUP_KEY, JSON.stringify(accountInfo));
};

export const getPendingLawyerSignupKey = (): Record<string, unknown> => {
  const value = sessionStorage.getItem(PENDING_LAWYER_SIGNUP_KEY);
  if (!value) return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
};

export const clearPendingLawyerSignupKey = () => {
  sessionStorage.removeItem(PENDING_LAWYER_SIGNUP_KEY);
};
