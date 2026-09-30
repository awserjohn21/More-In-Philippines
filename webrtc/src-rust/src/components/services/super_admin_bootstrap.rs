//! First-boot Super Admin for a self-hosted instance.
//!
//! A database created from `db/schema.sql` has no accounts at all, and Super Admin is the only
//! role that can invite paralegals, approve lawyers or configure the instance — so without this
//! a fresh deployment cannot be administered.
//!
//! Runs **only when the instance has no super admin**. That check is what stops the variable
//! being an escalation path once someone holds the role.

use sqlx::PgPool;
use tracing::{error, info, warn};

/// Rough shape check. The point is to reject an obvious paste error before it becomes a row,
/// not to validate bech32 — a wrong-but-well-formed key simply cannot log in.
fn looks_like_npub(npub: &str) -> bool {
    npub.starts_with("npub1") && npub.len() >= 60 && npub.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Promotes or creates `BOOTSTRAP_SUPER_ADMIN_NPUB` as super admin, if the instance has none.
///
/// Never fatal: a deployment that cannot bootstrap should still serve, and say why in the log.
pub async fn bootstrap_super_admin(pool: &PgPool) {
    let Ok(npub) = std::env::var("BOOTSTRAP_SUPER_ADMIN_NPUB") else {
        return;
    };
    let npub = npub.trim();
    if npub.is_empty() {
        return;
    }

    if !looks_like_npub(npub) {
        warn!("[BOOTSTRAP] BOOTSTRAP_SUPER_ADMIN_NPUB is not an npub; ignoring");
        return;
    }

    let existing: Result<i64, _> =
        sqlx::query_scalar("SELECT count(*) FROM users WHERE is_super_admin = true")
            .fetch_one(pool)
            .await;

    match existing {
        Ok(0) => {}
        Ok(n) => {
            info!(
                count = n,
                "[BOOTSTRAP] super admin already exists; nothing to do"
            );
            return;
        }
        Err(e) => {
            error!(error = ?e, "[BOOTSTRAP] could not count super admins; skipping");
            return;
        }
    }

    // One statement so a row created by a concurrent login cannot slip in between a check and
    // an insert. `approved` because a super admin is not subject to lawyer approval.
    let res = sqlx::query(
        "INSERT INTO users (npub, is_lawyer, is_super_admin, approval_status)
         VALUES ($1, false, true, 'approved')
         ON CONFLICT (npub) DO UPDATE SET is_super_admin = true",
    )
    .bind(npub)
    .execute(pool)
    .await;

    match res {
        Ok(_) => info!(
            npub = %npub,
            "[BOOTSTRAP] super admin created from BOOTSTRAP_SUPER_ADMIN_NPUB — remove the \
             variable once you have signed in"
        ),
        Err(e) => error!(error = ?e, "[BOOTSTRAP] failed to create super admin"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REAL: &str = "[redacted]";

    #[test]
    fn accepts_a_real_npub() {
        assert!(looks_like_npub(REAL));
    }

    #[test]
    fn rejects_what_an_operator_actually_pastes_by_mistake() {
        for v in [
            "",
            "npub1",                                                           // truncated
            "npub1z5w6z6nmdp4q47s5fhlxwc8jpg",                                 // half a key
            "[redacted]", // the PRIVATE key
            "  npub1 with spaces inside 00000000000000000000000000000000000",
        ] {
            assert!(!looks_like_npub(v), "{v:?} should be rejected");
        }
    }

    #[test]
    fn rejects_an_nsec_outright() {
        // The single most damaging paste: a private key written into a config file and a
        // database row. It must never be accepted as an identity.
        assert!(!looks_like_npub(&REAL.replace("npub1", "nsec1")));
    }
}
