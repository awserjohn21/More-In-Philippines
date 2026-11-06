// src/services/probono.rs
use sqlx::{Pool, Postgres};

/// Whether `lawyer_id` currently holds an active (non-revoked) lawyer badge.
///
/// `account_badges` is keyed by `npub` (text), while `pro_bono_codes.lawyer_id`
/// and every other pro-bono table use `users.id` (integer) — hence the join.
/// This crate is a separate workspace member with no dependency on the main
/// crate's `components::services::badge_issuance` (they only share a
/// `DATABASE_URL`), so the check is duplicated here rather than imported.
pub async fn lawyer_has_active_badge(
    pool: &Pool<Postgres>,
    lawyer_id: i32,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar::<_, bool>(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM account_badges ab
            JOIN users u ON u.npub = ab.npub
            WHERE u.id = $1 AND ab.badge_type = 'lawyer' AND ab.revoked_at IS NULL
        )
        "#,
    )
    .bind(lawyer_id)
    .fetch_one(pool)
    .await
}
