export type AuthContextRole = "client" | "lawyer" | "super_admin" | "tech_admin" | "paralegal";

const ACTIVE_CONTEXT_KEY = "auth.activeContext";
const ACCOUNT_INFO_KEYS: Record<AuthContextRole, string> = {
  client: "accountInfo.client",
  lawyer: "accountInfo.lawyer",
  super_admin: "accountInfo.super_admin",
  tech_admin: "accountInfo.tech_admin",
  paralegal: "accountInfo.paralegal",
};

export const getAccountInfoKey = (role: AuthContextRole) => ACCOUNT_INFO_KEYS[role];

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
    value === "tech_admin" ||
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
