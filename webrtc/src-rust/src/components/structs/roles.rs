//! The Host's role has two names while it is being renamed.
//!
//! The product has always called the top persona "Host"; the stored and minted value used to be
//! `"super_admin"` (a live JWT claim, `users.role`, and rows in the tab matrix / badges / tickets). Renaming
//! it in one step would strand anything that only knows the old name -- a rolled-back image, a token issued a
//! minute ago, a browser still holding the old bundle -- so it ships in three releases (see migration
//! `081_role_vocabulary_accept_host_and_tech.sql`):
//!
//! * **A (done)** -- every check accepts BOTH names via [`is_host_role`]; what was minted and stored was still
//!   `"super_admin"`. No behaviour changes.
//! * **B (now, migration 083)** -- [`HOST_ROLE`] is `"host"` and the stored data was rewritten to match. Tokens
//!   minted before the flip still say `"super_admin"` and keep working through [`is_host_role`] until they
//!   are refreshed (which re-mints them as `"host"`) or expire.
//! * **C (later)** -- drop `"super_admin"` from [`is_host_role`] and from the DB CHECKs.
//!
//! Use these helpers at every site that asks "is this the Host?". Never compare to the literal, or stage B
//! becomes a hunt for the sites that were missed.

/// The Host role as it is MINTED into tokens and STORED. This is the single constant stage B changes.
pub const HOST_ROLE: &str = "host";

/// True for the Host under either of its names. Also the only thing that has to shrink in stage C.
pub fn is_host_role(role: &str) -> bool {
    matches!(role, "super_admin" | "host")
}

/// Collapses the Host's two names to [`HOST_ROLE`] and leaves every other role untouched. Use where a role
/// is used as a LOOKUP KEY (the tab matrix, the badge table) rather than just tested, so a `"host"` input
/// finds the rows that are still stored as `"super_admin"`.
pub fn canonical_role(role: &str) -> &str {
    if is_host_role(role) {
        HOST_ROLE
    } else {
        role
    }
}

/// True when two role strings name the same role, treating the Host's two names as one. Compare roles
/// with this rather than `==` whenever either side might be a stored literal (an eligibility ceiling, a
/// constant list) and the other a role that has already been through [`canonical_role`]: those only
/// agree by accident while [`HOST_ROLE`] happens to equal the literal.
pub fn same_role(a: &str, b: &str) -> bool {
    canonical_role(a) == canonical_role(b)
}

/// Whether `role` has a column in the tab-permission matrix: the Host (under either name) and the
/// paralegal. Written as a predicate, not a lookup in a list of literals, so it keeps working when
/// [`HOST_ROLE`] changes.
pub fn is_valid_tab_role(role: &str) -> bool {
    is_host_role(role) || role == "paralegal"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_role_treats_the_hosts_two_names_as_one() {
        assert!(same_role("host", "super_admin"));
        assert!(same_role("super_admin", "host"));
        assert!(same_role("host", HOST_ROLE));
        assert!(same_role("paralegal", "paralegal"));
        assert!(!same_role("paralegal", "host"));
        assert!(!same_role("lawyer", "super_admin"));
        assert!(!same_role("", "host"));
    }

    #[test]
    fn only_the_host_and_the_paralegal_have_a_tab_column() {
        for r in ["host", "super_admin", "paralegal", HOST_ROLE] {
            assert!(
                is_valid_tab_role(r),
                "{r:?} should have a tab-matrix column"
            );
        }
        for r in ["client", "lawyer", "tech", "", "Host", "admin"] {
            assert!(
                !is_valid_tab_role(r),
                "{r:?} must not have a tab-matrix column"
            );
        }
    }

    #[test]
    fn both_names_are_the_host() {
        assert!(is_host_role("super_admin"));
        assert!(is_host_role("host"));
    }

    #[test]
    fn nothing_else_is_the_host() {
        for r in [
            "client",
            "lawyer",
            "paralegal",
            "tech",
            "",
            "Host",
            "SUPER_ADMIN",
            "admin",
        ] {
            assert!(!is_host_role(r), "{r:?} must not be treated as the Host");
        }
    }

    #[test]
    fn canonical_role_collapses_only_the_host() {
        assert_eq!(canonical_role("host"), HOST_ROLE);
        assert_eq!(canonical_role("super_admin"), HOST_ROLE);
        assert_eq!(canonical_role("paralegal"), "paralegal");
        assert_eq!(canonical_role("tech"), "tech");
        assert_eq!(canonical_role("client"), "client");
    }

    #[test]
    fn host_role_is_a_name_the_host_answers_to() {
        assert!(is_host_role(HOST_ROLE));
    }
}
