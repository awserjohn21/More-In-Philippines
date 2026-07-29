// `super_admin` here is the wire role value, not a display label -- the product/UI term is
// "Host" (see CLAUDE.md, the Host Dashboard, and `__tests__/hostdashboard/`), but the literal
// stays "super_admin" everywhere it crosses a boundary: this union member, the derived
// localStorage key below, `users.is_super_admin`, the JWT `role` claim, the `/api/superadmin/*`
// and `/superadmin/*` path prefixes, and every `role IN ('super_admin', ...)` DB CHECK
// constraint. Renaming this union member (or `ACCOUNT_INFO_KEYS.super_admin` below) would
// silently orphan the `accountInfo.super_admin` key already sitting in every logged-in Host's
// browser localStorage -- a rename here is a data migration, not a find-and-replace. See
// webrtc/docs/Change-Code-docs.md ("Super Admin vs Host") for the full boundary list and why
// the identifier rename is deferred until PR #243 merges.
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
