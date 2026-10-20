//! `PUT /api/profile/practice_details`: the year the lawyer was admitted to the bar, stored so the
//! Lawyers list (`GET /db_api/lawyers`) and the phone app can show "12 years" without reading Nostr
//! relays. The lawyer's own Nostr profile also carries it: the profile page publishes it, then
//! sends the same value here. Optional: no year clears it. Open to any lawyer, approved or not;
//! the role is read from the `users` row, not the token.

use actix_web::{middleware::from_fn, web, HttpResponse};
use chrono::Datelike;
use serde::Deserialize;
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::bearer_auth_middleware;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

const EARLIEST_YEAR: i32 = 1900;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/profile/practice_details")
            .wrap(from_fn(bearer_auth_middleware))
            .route(web::put().to(put_practice_details)),
    );
}

#[derive(Deserialize)]
pub struct PracticeDetailsBody {
    pub practicing_since: Option<i32>,
}

/// A year no earlier than 1900 and not in the future; a future year would show negative years.
pub fn check_practicing_since(
    year: Option<i32>,
    current_year: i32,
) -> Result<Option<i16>, ApiError> {
    let Some(year) = year else { return Ok(None) };
    if !(EARLIEST_YEAR..=current_year).contains(&year) {
        return Err(ApiError::BadRequest(format!(
            "practicing_since must be a year from {EARLIEST_YEAR} to {current_year}"
        )));
    }
    Ok(Some(year as i16))
}

pub async fn put_practice_details(
    claims: Claims,
    pool: web::Data<PgPool>,
    body: web::Json<PracticeDetailsBody>,
) -> Result<HttpResponse, ApiError> {
    let role: Option<String> = sqlx::query_scalar("SELECT role FROM users WHERE id = $1")
        .bind(claims.user_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "DB error reading role for practice details");
            ApiError::Db(e)
        })?;
    if role.as_deref() != Some("lawyer") {
        return Err(ApiError::Forbidden("Only lawyers can set this".into()));
    }

    let practicing_since =
        check_practicing_since(body.practicing_since, chrono::Utc::now().year())?;

    sqlx::query(
        "INSERT INTO lawyer_profiles (user_id, practicing_since)
         VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE
            SET practicing_since = EXCLUDED.practicing_since, updated_at = now()",
    )
    .bind(claims.user_id)
    .bind(practicing_since)
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error storing practice details");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::NoContent().finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn year_must_be_between_1900_and_now() {
        assert_eq!(check_practicing_since(None, 2026).unwrap(), None);
        assert_eq!(
            check_practicing_since(Some(2014), 2026).unwrap(),
            Some(2014)
        );
        assert_eq!(
            check_practicing_since(Some(2026), 2026).unwrap(),
            Some(2026)
        );
        assert!(check_practicing_since(Some(1899), 2026).is_err());
        assert!(check_practicing_since(Some(2027), 2026).is_err());
    }
}
