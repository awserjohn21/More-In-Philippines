// src/services/probono.rs
use chrono::Datelike;
use sqlx::{Pool, Postgres, Row};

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

pub async fn has_user_used_probono_this_month(
    db: &Pool<Postgres>,
    user_id: i32,
) -> Result<Option<(i32, String)>, sqlx::Error> {
    let now = chrono::Utc::now();
    let current_month = now.month() as i32;
    let current_year = now.year();

    let result = sqlx::query(
        r#"
        SELECT pbu.lawyer_id, u.npub as lawyer_name
        FROM pro_bono_monthly_usage pbu
        JOIN users u ON pbu.lawyer_id = u.id
        WHERE pbu.user_id = $1 
          AND pbu.booking_month = $2
          AND pbu.booking_year = $3
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .bind(current_month)
    .bind(current_year)
    .fetch_optional(db)
    .await?;

    if let Some(row) = result {
        let lawyer_id: i32 = row.get("lawyer_id");
        let lawyer_name: String = row.get("lawyer_name");
        Ok(Some((lawyer_id, lawyer_name)))
    } else {
        Ok(None)
    }
}
