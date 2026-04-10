export type AuthContextRole = "client" | "lawyer";

const ACTIVE_CONTEXT_KEY = "auth.activeContext";
const ACCOUNT_INFO_KEYS: Record<AuthContextRole, string> = {
  client: "accountInfo.client",
  lawyer: "accountInfo.lawyer",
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
  if (value === "client" || value === "lawyer") {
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
