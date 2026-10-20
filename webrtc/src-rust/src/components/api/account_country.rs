//! The caller's country, chosen by them. Self-scoped by JWT; no IDOR surface.
//!
//! It decides whether a Pro Bono request needs a Certificate of Indigency (a Philippine
//! document): see `screening::certificate_required`. The user picks it, helped by their
//! device's location; only the two-letter code is stored, never a position.
//!
//! Runtime `sqlx::query*` rather than the macros, matching `account_tour`, so the new column
//! does not force a `.sqlx/` regeneration on every branch that builds this.

use actix_web::{web, HttpRequest, HttpResponse};
use serde::Deserialize;
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::errors::ApiError;

#[derive(Debug, Deserialize)]
pub struct SetCountryRequest {
    pub country: String,
}

/// An ISO 3166 alpha-2 code in upper case, or `None` for anything else.
fn normalized_country(value: &str) -> Option<String> {
    let code = value.trim().to_ascii_uppercase();
    (code.len() == 2 && code.chars().all(|c| c.is_ascii_uppercase())).then_some(code)
}

/// GET /api/account/country — `{ "country": "PH" | null }`.
pub async fn get_account_country(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req)?;
    let country: Option<String> = sqlx::query_scalar("SELECT country FROM users WHERE npub = $1")
        .bind(&claims.sub)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "[COUNTRY] failed to read country");
            ApiError::Db(e)
        })?
        .ok_or_else(|| ApiError::user_not_found("Account not found"))?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "country": country })))
}

/// PUT /api/account/country — `{ "country": "JP" }`; answers like GET.
pub async fn set_account_country(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    payload: web::Json<SetCountryRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req)?;
    let country = normalized_country(&payload.country)
        .ok_or_else(|| ApiError::BadRequest("country must be a two-letter ISO code".into()))?;
    let updated = sqlx::query("UPDATE users SET country = $2 WHERE npub = $1")
        .bind(&claims.sub)
        .bind(&country)
        .execute(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "[COUNTRY] failed to save country");
            ApiError::Db(e)
        })?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::user_not_found("Account not found"));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "country": country })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_country_is_a_two_letter_code_in_upper_case() {
        assert_eq!(normalized_country("PH").as_deref(), Some("PH"));
        assert_eq!(normalized_country(" jp ").as_deref(), Some("JP"));
        for bad in ["", "P", "PHL", "Philippines", "1A", "P-", "ÑA"] {
            assert_eq!(normalized_country(bad), None, "{bad:?}");
        }
    }
}
