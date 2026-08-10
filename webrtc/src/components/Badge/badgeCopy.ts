import { getActiveAuthContext } from "../Utils/AuthContext";

/**
 * Shared display strings for the two badge surfaces (`AccountBadgePage` and
 * `ProfileSettings/components/ProfileBadge`), which render the same
 * `GET /api/account/badge` payload in different UI kits.
 *
 * There is deliberately no `end_user` entry: the end-user badge was removed
 * 2026-07-24 (a badge attests a vouched-for role, and self-registration vouches
 * for nothing). Badges cover the four vouched-for roles only.
 */
export const BADGE_LABELS: Record<string, string> = {
    lawyer: "Verified Lawyer",
    tech_admin: "Tech Admin",
    paralegal: "Paralegal",
    super_admin: "Super Admin",
};

/**
 * Body copy for the "badge pending" state (a 404 from `GET /api/account/badge`,
 * which is an expected state rather than an error).
 *
 * Role-aware because the reason a badge is missing differs by role, and the
 * previous single hardcoded string described the lawyer approval flow to
 * everyone. For a lawyer, pending is normal and self-resolving — they are
 * waiting on approval. For staff roles the badge is issued at invite redemption
 * or first login, so a missing badge means best-effort issuance failed and the
 * user cannot fix it themselves; point them at an administrator instead of
 * telling them to wait for an approval that will never come.
 */
export const pendingBadgeMessage = (): string => {
    switch (getActiveAuthContext()) {
        case "lawyer":
            return "You don't have a badge yet. Your badge is issued once a Super Admin or Paralegal approves your application. Check back after approval.";
        case "tech_admin":
        case "paralegal":
        case "super_admin":
            return "You don't have a badge yet. Staff badges are issued automatically — if this persists, contact your administrator.";
        default:
            return "You don't have a badge yet.";
    }
};
