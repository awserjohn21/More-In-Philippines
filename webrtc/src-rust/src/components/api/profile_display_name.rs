//! `PUT /api/profile/display_name`: the lawyer's Nostr display name, stored as the directory's
//! fallback when relays are unreachable. Open to any lawyer, approved or not; the role is read
//! from the `users` row, not the token.

use actix_web::{middleware::from_fn, web, HttpResponse};
use serde::Deserialize;
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::bearer_auth_middleware;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

const MAX_DISPLAY_NAME_CHARS: usize = 100;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/profile/display_name")
            .wrap(from_fn(bearer_auth_middleware))
            .route(web::put().to(put_display_name)),
    );
}

#[derive(Deserialize)]
pub struct DisplayNameBody {
    pub display_name: String,
}

/// Strips control characters, trims, and enforces 1..=100 characters.
pub fn clean_display_name(raw: &str) -> Result<String, ApiError> {
    let cleaned: String = raw.chars().filter(|c| !c.is_control()).collect();
    let cleaned = cleaned.trim();
    let len = cleaned.chars().count();
    if len == 0 || len > MAX_DISPLAY_NAME_CHARS {
        return Err(ApiError::BadRequest(format!(
            "display_name must be 1 to {MAX_DISPLAY_NAME_CHARS} characters"
        )));
    }
    Ok(cleaned.to_string())
}

pub async fn put_display_name(
    claims: Claims,
    pool: web::Data<PgPool>,
    body: web::Json<DisplayNameBody>,
) -> Result<HttpResponse, ApiError> {
    let role: Option<String> = sqlx::query_scalar("SELECT role FROM users WHERE id = $1")
        .bind(claims.user_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "DB error reading role for display name");
            ApiError::Db(e)
        })?;
    if role.as_deref() != Some("lawyer") {
        return Err(ApiError::Forbidden("Only lawyers can set this".into()));
    }

    let name = clean_display_name(&body.display_name)?;
    sqlx::query(
        "INSERT INTO lawyer_profiles (user_id, nostr_display_name, nostr_display_name_updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (user_id) DO UPDATE
            SET nostr_display_name = EXCLUDED.nostr_display_name,
                nostr_display_name_updated_at = now(), updated_at = now()",
    )
    .bind(claims.user_id)
    .bind(&name)
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error storing display name");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::NoContent().finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_and_strips_control_characters() {
        assert_eq!(
            clean_display_name("  Atty.\u{0}\n Reyes\t ").unwrap(),
            "Atty. Reyes"
        );
    }

    #[test]
    fn rejects_empty_or_control_only() {
        assert!(clean_display_name("   ").is_err());
        assert!(clean_display_name("\u{7}\n").is_err());
    }

    #[test]
    fn length_counts_characters_not_bytes() {
        assert!(clean_display_name(&"é".repeat(100)).is_ok());
        assert!(clean_display_name(&"é".repeat(101)).is_err());
    }
}
