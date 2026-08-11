import { AuthContextRole } from "../Utils/AuthContext";

export type TabPermissionStatus = "idle" | "loading" | "ready" | "error";

/**
 * State and actions for the Host Dashboard's tab-visibility/authorization matrix
 * (`GET /api/tab_permissions/me`). Shared by `SuperAdminMain` (sidebar + pane gating) and
 * `TabGuard` (non-shell route gating) so both read one fetched copy and can never disagree.
 *
 * `status` is a 4-value enum specifically so "still loading" and "fetch failed" and
 * "genuinely zero grants" can never collapse into the same on-screen state — that collapse
 * (a bare `string[] | null`) is what made the original bug (a denied tab reading as a logout)
 * indistinguishable from a network blip.
 */
export type TabPermissionState = {
  tabKeys: string[];
  status: TabPermissionStatus;
  error: string | null;
  loadedForContext: AuthContextRole | null;
  load: (opts?: { force?: boolean }) => Promise<void>;
  invalidate: () => void;
  reset: () => void;
};
