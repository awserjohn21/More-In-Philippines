/**
 * Where each role goes after login, and what a non-`ok` status means for them.
 *
 * This replaces five copies of the same post-login `if (status === ...)` ladder, one per login
 * page. Pure — no React, no JSX, no store access — so the routing rules are unit-testable
 * without rendering anything.
 */

import { AuthContextRole } from "../Utils/AuthContext";

/** Resolved server-side from the `users` row; see `unified_auth::resolve_role`. */
export type LoginRole = AuthContextRole;

/** The unified endpoint's response. Every field is always present, `null` where inapplicable. */
export interface UnifiedLoginResponse {
  status: "ok" | "pending_approval" | "rejected" | "needs_verification";
  role: LoginRole;
  message: string | null;
  npub: string;
  token: string | null;
  approval_status: string | null;
  is_head_tech_admin: boolean | null;
  rejection_feedback: string | null;
}

export type AlertVariant = "success" | "warning" | "danger";

export type LoginOutcome =
  | { kind: "navigate"; to: string; alert?: { message: string; variant: AlertVariant } }
  | { kind: "panel"; panel: "pending" | "rejected"; message: string };

export interface RolePolicy {
  /** Written to sessionStorage and used as the `accountInfo.<role>` namespace. */
  context: AuthContextRole;
  /** Seed `useAffidavitState.formData.npub` — the affidavit wizard reads it. Lawyer only. */
  seedAffidavitNpub?: boolean;
  /** Extra fields merged into the namespaced accountInfo payload. */
  accountInfoExtras?: (resp: UnifiedLoginResponse) => Record<string, unknown>;
  resolve: (
    resp: UnifiedLoginResponse,
    ctx: { npub: string; redirect: string | null }
  ) => LoginOutcome;
}

/**
 * Where an already-authenticated user of each role belongs.
 *
 * All three Host personas land on `/superadmin`, *not* a specific tab: `SuperAdminIndexRedirect`
 * resolves the first tab the live `persona_tab_permissions` matrix grants them, which is
 * configurable per role at runtime. Hardcoding a tab here would bypass that.
 */
export const ROLE_HOME: Record<LoginRole, string> = {
  super_admin: "/superadmin",
  tech_admin: "/superadmin",
  paralegal: "/superadmin",
  lawyer: "/admin/dashboard",
  client: "/home",
};

/**
 * Only same-origin relative paths may be navigated to.
 *
 * The `startsWith("/")` check this replaces accepted protocol-relative `//evil.com`, which
 * `navigate()` pushes as an absolute cross-origin URL — an open redirect. `/\` is the
 * backslash variant some browsers normalize the same way.
 */
export function sanitizeRedirect(raw: string | null): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/")) return null;
  if (raw.startsWith("//") || raw.startsWith("/\\")) return null;
  return raw;
}

/** Host personas have nowhere to go while unapproved, so they get an in-page panel. */
const staffResolve =
  (role: LoginRole): RolePolicy["resolve"] =>
  (resp) => {
    if (resp.status === "pending_approval") {
      return {
        kind: "panel",
        panel: "pending",
        message: resp.message ?? "Your account is pending approval.",
      };
    }
    if (resp.status !== "ok") {
      return {
        kind: "panel",
        panel: "rejected",
        message: resp.message ?? "This account can't sign in.",
      };
    }
    return {
      kind: "navigate",
      to: ROLE_HOME[role],
      alert: { message: resp.message ?? "Login successful", variant: "success" },
    };
  };

export const LOGIN_POLICIES: Record<LoginRole, RolePolicy> = {
  super_admin: {
    context: "super_admin",
    resolve: staffResolve("super_admin"),
  },

  tech_admin: {
    context: "tech_admin",
    // Persisted because Head-only UI reads it back out of accountInfo rather than re-deriving
    // it from the JWT.
    accountInfoExtras: (resp) => ({ isHeadTechAdmin: resp.is_head_tech_admin ?? false }),
    resolve: staffResolve("tech_admin"),
  },

  paralegal: {
    context: "paralegal",
    resolve: staffResolve("paralegal"),
  },

  lawyer: {
    context: "lawyer",
    seedAffidavitNpub: true,
    // A pending or rejected lawyer navigates to /profile rather than seeing a panel: /profile
    // renders `AffidavitStatus`, which is where they read their feedback and resubmit. Do not
    // "unify" this into the staff panel treatment — it would strip the resubmission path.
    resolve: (resp, ctx) => {
      const npub = resp.npub || ctx.npub;
      switch (resp.status) {
        case "needs_verification":
          return { kind: "navigate", to: `/admin/signup?npub=${encodeURIComponent(npub)}` };
        case "pending_approval":
          return {
            kind: "navigate",
            to: "/profile",
            alert: {
              message: resp.message ?? "Your account is pending Super Admin approval",
              variant: "warning",
            },
          };
        case "rejected":
          return {
            kind: "navigate",
            to: "/profile",
            alert: {
              message:
                "Your application was rejected." +
                (resp.rejection_feedback ? ` Reason: ${resp.rejection_feedback}` : ""),
              variant: "danger",
            },
          };
        default:
          return {
            kind: "navigate",
            to: ROLE_HOME.lawyer,
            alert: { message: resp.message ?? "Login successful", variant: "success" },
          };
      }
    },
  },

  client: {
    context: "client",
    resolve: (resp, ctx) => ({
      kind: "navigate",
      to: ctx.redirect ?? ROLE_HOME.client,
      alert: { message: resp.message ?? "Login successful", variant: "success" },
    }),
  },
};
