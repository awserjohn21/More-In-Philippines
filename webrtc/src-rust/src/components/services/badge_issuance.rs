//! Role-agnostic account-badge issuance.
//!
//! Generalizes the original lawyer-only `attempt_badge_generation` into a helper
//! every account-lifecycle touchpoint can call (approval, signup, invite redeem,
//! first admin login). Issuance is **best-effort and non-fatal**: a failure here
//! is logged and swallowed so it can never break the parent request (approval,
//! signup, etc.), exactly like the shipped lawyer behavior.
//!
//! Re-issue model (decided): privileged roles (everything except `end_user`)
//! **revoke + reissue** — the old active row is stamped `revoked_at` and a new
//! row is inserted, retaining history per the Security Plan offboarding rule.
//! `end_user` badges **UPSERT** in place against the active partial-unique index.
//!
//! The badge image contains PII (name + npub) but is a credential the owner is
//! meant to display, so it stays plaintext `TEXT` — out of scope for the
//! not-yet-shipped pgcrypto rollout. The image body is NEVER logged.

use base64::{engine::general_purpose, Engine as _};
use chrono::Utc;
use serde_json::json;
use sqlx::PgPool;
use tracing::{error, warn};

use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::badge_generator::generate_badge_image;

/// The closed set of badge types, mirrored by the DB
/// `account_badges_badge_type_check` constraint. Validated before any insert.
pub const VALID_BADGE_TYPES: &[&str] = &[
    "lawyer",
    "end_user",
    "tech_admin",
    "paralegal",
    "super_admin",
];

/// Issue the badge only if the account has no active badge yet (lazy issuance).
///
/// Used for seeded roles with no natural "creation event" in application code
/// (e.g. Super Admin, badged on first authenticated login). Unlike
/// [`attempt_account_badge`], this will NOT revoke + reissue on every call, so it
/// is safe to invoke on a hot path like login. Best-effort and non-fatal.
pub async fn attempt_account_badge_if_absent(pool: &PgPool, npub: &str, badge_type: &str) {
    match sqlx::query_scalar!(
        "SELECT EXISTS(SELECT 1 FROM account_badges WHERE npub = $1 AND revoked_at IS NULL)",
        npub
    )
    .fetch_one(pool)
    .await
    {
        Ok(Some(true)) => {} // already has an active badge — nothing to do
        Ok(_) => attempt_account_badge(pool, npub, badge_type).await,
        Err(e) => error!(error = ?e, npub, badge_type, "badge lazy-issue check failed"),
    }
}

/// Generate (or re-issue) the platform badge for `npub` as `badge_type`.
///
/// Best-effort: all failures are logged and swallowed. Never returns an error to
/// the caller so it can be dropped into any lifecycle path without risk.
pub async fn attempt_account_badge(pool: &PgPool, npub: &str, badge_type: &str) {
    if !VALID_BADGE_TYPES.contains(&badge_type) {
        // Programming error — badge_type is server-derived, never client input.
        error!(
            npub,
            badge_type, "badge issuance skipped: invalid badge_type"
        );
        return;
    }

    // Resolve a display name best-effort across the sources that actually hold
    // one server-side (lawyers → latest affidavit submission; tech_admin /
    // paralegal → admin_persona_profiles). End-users / super admins have no
    // stored name, so the npub is the fallback identity on the card.
    let row = match sqlx::query!(
        r#"
        SELECT
            u.id AS user_id,
            COALESCE(
                (SELECT full_name FROM affidavit_screening_submissions
                 WHERE lawyer_id = u.id ORDER BY created_at DESC LIMIT 1),
                (SELECT full_name FROM admin_persona_profiles
                 WHERE user_id = u.id ORDER BY id DESC LIMIT 1),
                u.npub
            ) AS "full_name!",
            (SELECT id FROM affidavit_screening_submissions
             WHERE lawyer_id = u.id ORDER BY created_at DESC LIMIT 1) AS submission_id
        FROM users u
        WHERE u.npub = $1
        "#,
        npub
    )
    .fetch_optional(pool)
    .await
    {
        Ok(Some(r)) => r,
        Ok(None) => {
            warn!(npub, badge_type, "badge issuance skipped: no user found");
            return;
        }
        Err(e) => {
            error!(error = ?e, npub, badge_type, "badge issuance failed (fetch)");
            return;
        }
    };

    // Lawyers link their affidavit submission; every other role leaves it NULL.
    let submission_id = if badge_type == "lawyer" {
        row.submission_id
    } else {
        None
    };

    let image_bytes = generate_badge_image(&row.full_name, npub, Utc::now(), badge_type);
    let b64 = general_purpose::STANDARD.encode(&image_bytes);
    let badge_data = format!("data:image/jpeg;base64,{}", b64);

    let (event_type, badge_version) = if badge_type == "end_user" {
        match upsert_end_user_badge(pool, npub, &badge_data).await {
            Ok(v) => ("badge.issued", v),
            Err(e) => {
                error!(error = ?e, npub, "badge issuance failed (end_user upsert)");
                return;
            }
        }
    } else {
        match revoke_and_reissue(pool, npub, badge_type, &badge_data, submission_id).await {
            Ok((reissued, v)) => (
                if reissued {
                    "badge.reissued"
                } else {
                    "badge.issued"
                },
                v,
            ),
            Err(e) => {
                error!(error = ?e, npub, badge_type, "badge issuance failed (reissue)");
                return;
            }
        }
    };

    // Audit trail — ids / role / version only, never the image body.
    log_event(
        pool,
        LogEventParams {
            category: "badge",
            event_type,
            severity: "info",
            actor_user_id: Some(row.user_id),
            actor_npub: Some(npub),
            actor_role: Some(badge_type),
            message: "Account badge issued",
            details: Some(json!({
                "npub": npub,
                "badge_type": badge_type,
                "badge_version": badge_version,
            })),
        },
    )
    .await;
}

/// UPSERT the single active badge for an end-user, bumping `badge_version` on
/// conflict. Uses the active partial-unique index as the conflict arbiter.
/// Returns the resulting `badge_version`.
async fn upsert_end_user_badge(
    pool: &PgPool,
    npub: &str,
    badge_data: &str,
) -> Result<i16, sqlx::Error> {
    let rec = sqlx::query!(
        r#"
        INSERT INTO account_badges (npub, badge_type, badge_image, submission_id, badge_version)
        VALUES ($1, 'end_user', $2, NULL, 1)
        ON CONFLICT (npub) WHERE revoked_at IS NULL
        DO UPDATE SET
            badge_image   = EXCLUDED.badge_image,
            issued_at     = NOW(),
            badge_version = account_badges.badge_version + 1
        RETURNING badge_version
        "#,
        npub,
        badge_data
    )
    .fetch_one(pool)
    .await?;
    Ok(rec.badge_version)
}

/// Revoke the current active badge (if any) and insert a fresh one, retaining
/// history. Runs in a transaction so the active partial-unique index never sees
/// two live rows. Returns `(was_reissue, new_badge_version)`.
async fn revoke_and_reissue(
    pool: &PgPool,
    npub: &str,
    badge_type: &str,
    badge_data: &str,
    submission_id: Option<i64>,
) -> Result<(bool, i16), sqlx::Error> {
    let mut tx = pool.begin().await?;

    let revoked = sqlx::query!(
        "UPDATE account_badges SET revoked_at = NOW() WHERE npub = $1 AND revoked_at IS NULL",
        npub
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();

    let rec = sqlx::query!(
        r#"
        INSERT INTO account_badges (npub, badge_type, badge_image, submission_id, badge_version)
        VALUES (
            $1, $2, $3, $4,
            COALESCE((SELECT MAX(badge_version) FROM account_badges WHERE npub = $1), 0) + 1
        )
        RETURNING badge_version
        "#,
        npub,
        badge_type,
        badge_data,
        submission_id
    )
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((revoked > 0, rec.badge_version))
}
