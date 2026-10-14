//! The Host's role name.
//!
//! The product has always called the top persona "Host"; the stored and minted value used to be
//! `"super_admin"`. The rename shipped in three releases (see migrations `081`, `083` and `088`):
//!
//! * **A** -- every check accepted BOTH names while `"super_admin"` was still stored and minted.
//! * **B** -- [`HOST_ROLE`] became `"host"` and the stored data was rewritten to match.
//! * **C (now, migration 088)** -- `"super_admin"` is no longer a role anywhere: the DB CHECKs accept `host`
//!   alone and so does [`is_host_role`]. A token still carrying the old name is not a session any more
//!   ([`is_session_role`] is false for it), so its holder is sent back to the login page, where one
//!   challenge-response mints a `host` token.
//!
//! What stays `super_admin` is not a role value but a **context key** the browser already holds: the
//! `X-Auth-Context` header it sends, the `refresh_token_super_admin` cookie name, the `/superadmin/*` and
//! `/api/superadmin/*` paths, and the `accountInfo.super_admin` localStorage key. Those select which cookie
//! to read and carry no authority; see `global_auth::refresh_cookie_name_for_role`.
//!
//! Use these helpers at every site that asks "is this the Host?" rather than comparing to a literal.

/// The Host role as it is MINTED into tokens and STORED.
pub const HOST_ROLE: &str = "host";

/// True for the Host.
pub fn is_host_role(role: &str) -> bool {
    role == HOST_ROLE
}

/// Whether `role` is one a session token can carry: the four roles the app mints. Anything else -- including
/// the retired `"super_admin"` -- is not a session and must be sent back to sign in, not carried forward.
pub fn is_session_role(role: &str) -> bool {
    matches!(role, "client" | "lawyer" | "paralegal") || is_host_role(role)
}

/// Whether `role` has a column in the tab-permission matrix: the Host and the paralegal.
pub fn is_valid_tab_role(role: &str) -> bool {
    is_host_role(role) || role == "paralegal"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_host_and_the_paralegal_have_a_tab_column() {
        for r in ["host", "paralegal", HOST_ROLE] {
            assert!(
                is_valid_tab_role(r),
                "{r:?} should have a tab-matrix column"
            );
        }
        for r in [
            "client",
            "lawyer",
            "tech",
            "",
            "Host",
            "admin",
            "super_admin",
        ] {
            assert!(
                !is_valid_tab_role(r),
                "{r:?} must not have a tab-matrix column"
            );
        }
    }

    #[test]
    fn host_is_the_host() {
        assert!(is_host_role("host"));
        assert!(is_host_role(HOST_ROLE));
    }

    #[test]
    fn nothing_else_is_the_host_including_the_retired_name() {
        for r in [
            "client",
            "lawyer",
            "paralegal",
            "tech",
            "",
            "Host",
            "SUPER_ADMIN",
            "admin",
            "super_admin",
        ] {
            assert!(!is_host_role(r), "{r:?} must not be treated as the Host");
        }
    }

    #[test]
    fn a_retired_or_unknown_role_is_not_a_session() {
        for r in ["client", "lawyer", "paralegal", "host"] {
            assert!(is_session_role(r), "{r:?} is a session role");
        }
        for r in ["super_admin", "tech", "tech_admin", "", "admin"] {
            assert!(!is_session_role(r), "{r:?} must not be a session role");
        }
    }
}
