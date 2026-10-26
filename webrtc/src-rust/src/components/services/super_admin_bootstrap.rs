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

/// Splits the comma-separated env value into npubs, or returns the first entry that isn't one.
///
/// All-or-nothing on purpose: a typo in the backup entry would otherwise silently seed only the
/// primary, leaving exactly the single-holder instance the second entry exists to prevent — and
/// the operator would have no reason to read the log.
fn parse_npub_list(raw: &str) -> Result<Vec<&str>, &str> {
    let mut npubs: Vec<&str> = raw
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    // Sorted before dedup: `dedup` only removes *adjacent* repeats, so the same npub listed
    // first and last would otherwise survive as two entries.
    npubs.sort_unstable();
    npubs.dedup();

    match npubs.iter().find(|n| !looks_like_npub(n)) {
        Some(bad) => Err(bad),
        None => Ok(npubs),
    }
}

/// Promotes or creates every npub in `BOOTSTRAP_SUPER_ADMIN_NPUB` as super admin, if the
/// instance has none.
///
/// Comma-separated, so an operator can seed a **backup** account alongside their own. Nothing
/// in the app can create a second super admin — invites only issue `paralegal` (migration 045)
/// — and this function is inert once one exists, so an instance that seeds exactly one holder
/// has no recovery path if that key is lost short of hand-written SQL. Seeding two at first
/// boot is the only cheap insurance, and it has to be taken then or not at all.
///
/// Never fatal: a deployment that cannot bootstrap should still serve, and say why in the log.
pub async fn bootstrap_super_admin(pool: &PgPool) {
    let Ok(raw) = std::env::var("BOOTSTRAP_SUPER_ADMIN_NPUB") else {
        return;
    };

    let npubs = match parse_npub_list(&raw) {
        Ok(list) if list.is_empty() => return,
        Ok(list) => list,
        Err(bad) => {
            warn!(
                value = %bad,
                "[BOOTSTRAP] BOOTSTRAP_SUPER_ADMIN_NPUB contains a value that is not an npub; \
                 seeding nothing"
            );
            return;
        }
    };

    let existing: Result<i64, _> =
        sqlx::query_scalar("SELECT count(*) FROM users WHERE role = 'host'")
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

    // One statement per npub so a row created by a concurrent login cannot slip in between a
    // check and an insert. No approval row: a super admin has no approval workflow.
    // Seeded one at a time, not as a multi-row insert: one bad npub must not cost the others.
    let mut seeded = 0usize;
    for npub in &npubs {
        let res = sqlx::query(
            "INSERT INTO users (npub, role)
             VALUES ($1, 'host')
             ON CONFLICT (npub) DO UPDATE SET role = 'host'",
        )
        .bind(npub)
        .execute(pool)
        .await;

        match res {
            Ok(_) => {
                seeded += 1;
                info!(npub = %npub, "[BOOTSTRAP] super admin created");
            }
            Err(e) => error!(error = ?e, npub = %npub, "[BOOTSTRAP] failed to create super admin"),
        }
    }

    if seeded == 1 {
        warn!(
            "[BOOTSTRAP] seeded a single super admin. Nothing in the app can create another, \
             and this bootstrap is inert once one exists — losing that key means hand-written \
             SQL. Consider listing a second, comma-separated, before first boot."
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REAL: &str = "npub1z7pvhrdej5ac4hlvnx05and5muhqqwx3lud7uchdvm6rz6k5025qnauxwm";

    #[test]
    fn accepts_a_real_npub() {
        assert!(looks_like_npub(REAL));
    }

    #[test]
    fn rejects_what_an_operator_actually_pastes_by_mistake() {
        for v in [
            "",
            "npub1",                                                           // truncated
            "npub1z7pvhrdej5ac4hlvnx05and5mu",                                 // half a key
            "nsec1z7pvhrdej5ac4hlvnx05and5muhqqwx3lud7uchdvm6rz6k5025qnauxwm", // the PRIVATE key
            "  npub1 with spaces inside 00000000000000000000000000000000000",
        ] {
            assert!(!looks_like_npub(v), "{v:?} should be rejected");
        }
    }

    /// A second valid npub, for the list cases. Differs from REAL only in its last character,
    /// which is enough — `looks_like_npub` is a shape check, not bech32 validation.
    const SECOND: &str = "npub1z7pvhrdej5ac4hlvnx05and5muhqqwx3lud7uchdvm6rz6k5025qnauxwk";

    #[test]
    fn seeds_a_primary_and_a_backup() {
        let raw = format!("{REAL},{SECOND}");
        let list = parse_npub_list(&raw).expect("both are npubs");
        assert_eq!(list.len(), 2, "the backup account is the whole point");
    }

    #[test]
    fn tolerates_the_whitespace_an_env_file_carries() {
        let raw = format!("  {REAL} , {SECOND}  ,");
        let list = parse_npub_list(&raw).expect("both are npubs");
        assert_eq!(list.len(), 2);
    }

    #[test]
    fn collapses_the_same_npub_listed_twice() {
        // Non-adjacent on purpose: plain `dedup` would let this through as two entries.
        let raw = format!("{REAL},{SECOND},{REAL}");
        let list = parse_npub_list(&raw).expect("all are npubs");
        assert_eq!(list.len(), 2, "a repeat is a typo, not a second holder");
    }

    #[test]
    fn one_bad_entry_seeds_nothing() {
        // The failure that matters: seeding only the primary would leave the single-holder
        // instance the backup exists to prevent, with nothing to prompt a second look.
        let trailing = format!("{REAL},nsec1oops");
        let leading = format!("nsec1oops,{REAL}");
        assert!(parse_npub_list(&trailing).is_err());
        assert!(parse_npub_list(&leading).is_err());
    }

    #[test]
    fn a_single_npub_still_works() {
        assert_eq!(parse_npub_list(REAL).expect("valid").len(), 1);
    }

    #[test]
    fn rejects_an_nsec_outright() {
        // The single most damaging paste: a private key written into a config file and a
        // database row. It must never be accepted as an identity.
        assert!(!looks_like_npub(&REAL.replace("npub1", "nsec1")));
    }
}
