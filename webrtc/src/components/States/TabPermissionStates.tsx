import { create } from "zustand";
import { TabPermissionState } from "./TabPermissionTypes";
import api, { extractApiError } from "../Utils/apiClient";
import { useTokenState } from "./AuthStates";
import { AuthContextRole, getActiveAuthContext } from "../Utils/AuthContext";
import { TAB_ELIGIBILITY, TabKey } from "../SuperAdmin/tabCatalog";

// Module-scope single-flight dedupe: SuperAdminMain and TabGuard both call load() on mount,
// and without this they'd fire two identical GETs. Mirrors the module-scope helper pattern
// already used in NostrStates.tsx.
let inflight: Promise<void> | null = null;

/**
 * Zustand store for the Host Dashboard tab-authorization matrix. Single source of truth for
 * both the sidebar (SuperAdminMain) and non-shell route gating (TabGuard) — see
 * TabPermissionTypes.tsx for why `status` is a 4-value enum.
 */
export const useTabPermissionState = create<TabPermissionState>((set, get) => ({
  tabKeys: [],
  status: "idle",
  error: null,
  loadedForContext: null,

  load: async (opts) => {
    const force = opts?.force ?? false;
    const activeContext = getActiveAuthContext();
    const { status, loadedForContext } = get();

    if (!force && status === "ready" && loadedForContext === activeContext) {
      return;
    }
    if (inflight) {
      return inflight;
    }

    set({ status: "loading" });
    const role: AuthContextRole = activeContext ?? "super_admin";
    inflight = api
      .get("/api/tab_permissions/me")
      .then((resp) => {
        const serverKeys: string[] = resp.data?.tab_keys ?? [];
        // Ceiling intersection client-side too, in case a stale DB row grants outside it.
        const tabKeys = serverKeys.filter((key) =>
          (TAB_ELIGIBILITY[key as TabKey] as readonly AuthContextRole[] | undefined)?.includes(
            role
          )
        );
        set({ tabKeys, status: "ready", error: null, loadedForContext: activeContext });
      })
      .catch((err) => {
        set({ status: "error", error: extractApiError(err) });
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  },

  invalidate: () => set({ status: "idle" }),

  reset: () => set({ tabKeys: [], status: "idle", error: null, loadedForContext: null }),
}));

// Subscribes to `useTokenState` rather than the reverse (AuthStates calling into this store)
// so `AuthStates.tsx` never has to import this module. That matters because
// `setupTests.ts` unconditionally imports AuthStates.tsx for every Jest test file; if
// AuthStates.tsx pulled this module in, every test would transitively load the real
// `apiClient.ts` -> `config/api.ts`, which uses `import.meta.env` and crashes under Jest's
// CJS transform. This module (and apiClient) is only ever evaluated when something that
// actually needs it (SuperAdminMain, TabGuard, the editor) imports it.
useTokenState.subscribe((state, prevState) => {
  if (state.authContext !== prevState.authContext) {
    // Role switch (including logout via `setAuthContext(null)`): invalidate so the next
    // mount refetches for the new context instead of serving a stale role's tabs.
    useTabPermissionState.getState().invalidate();
  }
  if (state.accessToken === null && prevState.accessToken !== null) {
    // Covers the `clearAccessToken()`-only call sites (apiClient's failed-refresh path,
    // AdminMain, Client/Home) that don't also call `setAuthContext(null)`.
    useTabPermissionState.getState().reset();
  }
});
