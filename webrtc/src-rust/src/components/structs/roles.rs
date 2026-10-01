//! The Host's role has two names while it is being renamed.
//!
//! The product has always called the top persona "Host"; the stored and minted value has always been
//! `"super_admin"` (a live JWT claim, `users.role`, and rows in the tab matrix / badges / tickets). Renaming
//! it in one step would strand anything that only knows the old name -- a rolled-back image, a token issued a
//! minute ago, a browser still holding the old bundle -- so it ships in three releases (see migration
//! `081_role_vocabulary_accept_host_and_tech.sql`):
//!
//! * **A (now)** -- every check accepts BOTH names via [`is_host_role`]; what is minted and stored is still
//!   [`HOST_ROLE`] = `"super_admin"`. No behaviour changes.
//! * **B (later)** -- flip [`HOST_ROLE`] to `"host"` and rewrite the stored data.
//! * **C (later)** -- drop `"super_admin"` from [`is_host_role`] and from the DB CHECKs.
//!
//! Use these helpers at every site that asks "is this the Host?". Never compare to the literal, or stage B
//! becomes a hunt for the sites that were missed.

/// The Host role as it is MINTED into tokens and STORED. This is the single constant stage B changes.
pub const HOST_ROLE: &str = "super_admin";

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

#[cfg(test)]
mod tests {
    use super::*;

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
