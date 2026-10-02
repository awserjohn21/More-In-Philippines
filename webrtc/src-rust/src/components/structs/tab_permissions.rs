//! Host-editable persona -> dashboard tab AUTHORIZATION matrix. This is a REAL authorization
//! source, not merely sidebar visibility: backend guards (see
//! `authentication::tab_guard::tab_decision`) consult it directly, bounded by the hard,
//! code-defined `TAB_ELIGIBILITY` ceiling below. The matrix can only RESTRICT within that
//! ceiling; it can never grant outside it. See `api::tab_permissions` and
//! `db/migrations/013_persona_tab_permissions.sql` / `021_tab_permissions_authoritative.sql` /
//! `045_remove_tech_admin_role.sql` (dropped the `tech_admin` role and the `tickets` /
//! `techadmin_calendar` tabs when that persona and its ticket board were removed).

use serde::{Deserialize, Serialize};

use crate::components::structs::roles::same_role;

pub const TAB_LAWYERS: &str = "lawyers";
pub const TAB_SCHEDULE: &str = "schedule";
pub const TAB_ACCOUNTS: &str = "accounts";
pub const TAB_LOGS: &str = "logs";
pub const TAB_TAB_PERMISSIONS: &str = "tab_permissions";
pub const TAB_BADGE: &str = "badge";
pub const TAB_GITHUB_CONFIG: &str = "github_config";
pub const TAB_BRANDING: &str = "branding";

/// Fixed, code-defined universe of dashboard tab keys. The DB stores `enabled` per
/// (role, tab_key); the set of valid keys itself is not admin-editable.
pub const VALID_TAB_KEYS: &[&str] = &[
    TAB_LAWYERS,
    TAB_SCHEDULE,
    TAB_ACCOUNTS,
    TAB_LOGS,
    TAB_TAB_PERMISSIONS,
    TAB_BADGE,
    TAB_GITHUB_CONFIG,
    TAB_BRANDING,
];

/// Roles the tab matrix has a column for, in their stored form. Test-only on purpose: production code asks
/// `roles::is_valid_tab_role`, a predicate, because a list of literals silently stops matching the Host the
/// moment `roles::HOST_ROLE` changes. The tests keep this list and assert it agrees with the predicate.
#[cfg(test)]
pub const VALID_TAB_ROLES: &[&str] = &["super_admin", "paralegal"];

/// Hard, code-defined authorization CEILING. The Host-editable matrix can only RESTRICT
/// within this set; it can never grant outside it. Effective access is
/// `tab_eligible(tab, role) && (role == "super_admin" || matrix_enabled(role, tab))`.
/// Changing this is a code change, a review, and a deploy -- never a runtime toggle.
///
/// `accounts` and `tab_permissions` are super_admin-only: both are privilege delegation
/// (invite creation; editing this very matrix), so they are deliberately never
/// Host-configurable for paralegal. `github_config` joins them for the same reason -- it
/// carries a secret (the Host's GitHub token) and decides where this deployment's
/// operational tickets get filed, so it is not paralegal-eligible either.
///
/// `branding` is super_admin-only on the same principle: it sets the product name, palette and
/// logo for the whole instance, including the pages shown before anyone logs in. That is the
/// deployment's identity rather than casework, and a persona that can restyle every client's
/// view of the firm is holding a different kind of authority than one screening applications.
///
/// MUST be kept in sync with the frontend ceiling at
/// `webrtc/src/components/SuperAdmin/tabCatalog.tsx` (`TAB_ELIGIBILITY`) -- see
/// `src/__tests__/hostdashboard/tabEligibility.parity.test.ts`. One entry per line so that
/// parity test can regex this block -- this file is deliberately excluded from `cargo fmt`
/// for exactly that reason; don't let a blanket format wrap these back onto multiple lines.
///
/// `"super_admin"` below is the wire role value the JWT `role` claim and `users.role`
/// use, not the "Host" product/UI term -- see `webrtc/docs/Change-Code-docs.md`.
pub const TAB_ELIGIBILITY: &[(&str, &[&str])] = &[
    (TAB_LAWYERS, &["super_admin", "paralegal"]),
    (TAB_LOGS, &["super_admin", "paralegal"]),
    (TAB_SCHEDULE, &["super_admin", "paralegal"]),
    (TAB_BADGE, &["super_admin", "paralegal"]),
    (TAB_ACCOUNTS, &["super_admin"]),
    (TAB_TAB_PERMISSIONS, &["super_admin"]),
    (TAB_GITHUB_CONFIG, &["super_admin"]),
    (TAB_BRANDING, &["super_admin"]),
];

/// Whether `role` is even ELIGIBLE for `tab_key` under the ceiling. This is checked before the
/// Host-editable matrix, so a tampered/stale `enabled = true` row can never grant outside it.
pub fn tab_eligible(tab_key: &str, role: &str) -> bool {
    TAB_ELIGIBILITY
        .iter()
        .find(|(t, _)| *t == tab_key)
        .is_some_and(|(_, roles)| roles.iter().any(|r| same_role(r, role)))
}

/// One row in the full matrix, as returned by `GET /api/superadmin/tab_permissions`.
/// `eligible` is computed server-side from `TAB_ELIGIBILITY` (never stored -- the ceiling is
/// code, not data), so the editor can render its locked cells from the server's own truth and
/// can never offer a cell the server would reject.
#[derive(Debug, Serialize, Deserialize)]
pub struct TabPermissionRow {
    pub role: String,
    pub tab_key: String,
    pub enabled: bool,
    pub eligible: bool,
}

/// One row of the bulk upsert body for `PUT /api/superadmin/tab_permissions`.
#[derive(Debug, Deserialize)]
pub struct TabPermissionUpdate {
    pub role: String,
    pub tab_key: String,
    pub enabled: bool,
}

#[derive(Debug, Deserialize)]
pub struct UpdateTabPermissionsRequest {
    pub updates: Vec<TabPermissionUpdate>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::components::structs::roles::is_valid_tab_role;

    #[test]
    fn eligibility_covers_exactly_valid_tab_keys() {
        let mut eligibility_keys: Vec<&str> = TAB_ELIGIBILITY.iter().map(|(t, _)| *t).collect();
        let mut valid_keys: Vec<&str> = VALID_TAB_KEYS.to_vec();
        eligibility_keys.sort_unstable();
        valid_keys.sort_unstable();
        assert_eq!(
            eligibility_keys, valid_keys,
            "TAB_ELIGIBILITY must cover exactly VALID_TAB_KEYS, no more, no less"
        );

        let unique: std::collections::HashSet<&str> = eligibility_keys.iter().copied().collect();
        assert_eq!(
            unique.len(),
            eligibility_keys.len(),
            "TAB_ELIGIBILITY has a duplicate tab_key"
        );
    }

    #[test]
    fn eligibility_roles_are_all_valid_tab_roles() {
        for (tab, roles) in TAB_ELIGIBILITY {
            for role in *roles {
                assert!(
                    is_valid_tab_role(role),
                    "TAB_ELIGIBILITY[{tab}] contains unknown role {role}"
                );
            }
        }
    }

    #[test]
    fn the_stored_role_list_and_the_production_predicate_agree() {
        for role in VALID_TAB_ROLES {
            assert!(
                is_valid_tab_role(role),
                "{role} is listed but the predicate rejects it"
            );
        }
    }

    #[test]
    fn eligibility_is_decided_by_role_not_by_which_name_the_host_is_spelled_with() {
        // A ceiling written with one spelling must still match a role that arrives with the other. Both
        // directions, for every tab: this is what makes flipping the Host's stored name safe.
        for tab in VALID_TAB_KEYS {
            assert_eq!(
                tab_eligible(tab, "host"),
                tab_eligible(tab, "super_admin"),
                "{tab}"
            );
        }
        assert!(tab_eligible("accounts", "host"));
        assert!(!tab_eligible("accounts", "paralegal"));
    }

    #[test]
    fn super_admin_is_eligible_for_every_tab() {
        for tab in VALID_TAB_KEYS {
            assert!(
                tab_eligible(tab, "super_admin"),
                "super_admin must be eligible for every tab, missing: {tab}"
            );
        }
    }

    #[test]
    fn client_and_lawyer_never_eligible() {
        for tab in VALID_TAB_KEYS {
            for role in ["client", "lawyer"] {
                assert!(
                    !tab_eligible(tab, role),
                    "{role} must never be eligible for {tab}"
                );
            }
        }
    }

    #[test]
    fn accounts_and_tab_permissions_are_super_admin_only() {
        for tab in [TAB_ACCOUNTS, TAB_TAB_PERMISSIONS, TAB_GITHUB_CONFIG] {
            {
                let role = "paralegal";
                assert!(
                    !tab_eligible(tab, role),
                    "{tab} must stay super_admin-only, {role} is ineligible"
                );
            }
        }
    }
}
