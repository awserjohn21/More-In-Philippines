//! Minimal `notifications` insert for the paywall binary.
//!
//! Deliberately duplicated rather than shared with the main crate's
//! `components::services::notifications`: `paywall` is a separate workspace member
//! (`src-rust/Cargo.toml` members = [".", "paywall"]) whose Cargo.toml has no dependency
//! on the main crate -- the two only share a `DATABASE_URL`. Runtime `sqlx::query` (not
//! the `query!` macro) matches the rest of this crate, which carries no `.sqlx` offline
//! data of its own, so this needs no `cargo sqlx prepare`.
//!
//! `notif_type` is a bare literal here for the same reason: the main crate's `NotifType`
//! enum isn't importable. The `notif_type` allowlist assertion in
//! `postman/collections/notifications.json` is the drift guard for this one site.

use sqlx::{Pool, Postgres};

/// Inserts at most one notification per `(recipient_user_id, notif_type, reference_id)`.
///
/// The conditional insert is the whole point. The only caller is `check_onchain_payment`,
/// a **client-polled GET** — a plain INSERT would append a row on every poll after the
/// payment settles. The caller also guards on the not-paid -> paid edge, but two
/// concurrent polls can both read `paid = false` and race past it, so uniqueness is
/// enforced here too. Scoping it to `reference_id` (the `btcpay_onchain_payments` row id)
/// makes the pair idempotent per payment without needing a partial unique index.
pub async fn create_notification_once(
    db: &Pool<Postgres>,
    recipient_user_id: i32,
    notif_type: &str,
    title: &str,
    body: Option<&str>,
    reference_id: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO notifications (recipient_user_id, notif_type, title, body, reference_id)
        SELECT $1, $2, $3, $4, $5
        WHERE NOT EXISTS (
            SELECT 1 FROM notifications
            WHERE recipient_user_id = $1 AND notif_type = $2 AND reference_id = $5
        )
        "#,
    )
    .bind(recipient_user_id)
    .bind(notif_type)
    .bind(title)
    .bind(body)
    .bind(reference_id)
    .execute(db)
    .await?;

    Ok(())
}
