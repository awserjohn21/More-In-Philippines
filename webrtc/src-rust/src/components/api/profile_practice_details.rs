//! `PUT /api/profile/practice_details`: the lawyer's location (a geohash) and the year they were
//! admitted to the bar, stored so the Lawyers list (`GET /db_api/lawyers`) and the phone app can
//! sort "nearest" and show "12 years" without reading Nostr relays. The lawyer's own Nostr profile
//! carries both: the profile page publishes it, then sends the same values here. Both optional,
//! with one rule for each: a field left out keeps the stored value, and `null` (or a blank geohash)
//! clears it. Open to any lawyer, approved or not; the role is read from the `users` row, not the
//! token.

use actix_web::{middleware::from_fn, web, HttpResponse};
use chrono::Datelike;
use serde::{Deserialize, Deserializer};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::bearer_auth_middleware;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

const EARLIEST_YEAR: i32 = 1900;
const MAX_GEOHASH_CHARS: usize = 12;
/// Geohash base-32 alphabet: digits and letters without a, i, l, o.
const GEOHASH_ALPHABET: &str = "0123456789bcdefghjkmnpqrstuvwxyz";

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/profile/practice_details")
            .wrap(from_fn(bearer_auth_middleware))
            .route(web::put().to(put_practice_details)),
    );
}

/// Tells a field that is missing (`None`) from one sent as `null` (`Some(None)`); serde's own
/// `Option` folds both into `None`.
fn present<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
pub struct PracticeDetailsBody {
    /// Missing keeps the stored geohash (the form could not geocode); `null` or blank clears it.
    #[serde(default, deserialize_with = "present")]
    pub geohash: Option<Option<String>>,
    /// Missing keeps the stored year; `null` clears it.
    #[serde(default, deserialize_with = "present")]
    pub practicing_since: Option<Option<i32>>,
}

/// Trims and lowercases; blank means "not set". Only geohash characters up to 12 are stored, so the
/// value the app decodes is always a real location.
pub fn clean_geohash(raw: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(raw) = raw else { return Ok(None) };
    let cleaned = raw.trim().to_ascii_lowercase();
    if cleaned.is_empty() {
        return Ok(None);
    }
    if cleaned.len() > MAX_GEOHASH_CHARS || !cleaned.chars().all(|c| GEOHASH_ALPHABET.contains(c)) {
        return Err(ApiError::BadRequest(format!(
            "geohash must be 1 to {MAX_GEOHASH_CHARS} geohash characters"
        )));
    }
    Ok(Some(cleaned))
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

    let set_geohash = body.geohash.is_some();
    let geohash = clean_geohash(body.geohash.as_ref().and_then(|g| g.as_deref()))?;
    let set_year = body.practicing_since.is_some();
    let practicing_since =
        check_practicing_since(body.practicing_since.flatten(), chrono::Utc::now().year())?;

    sqlx::query(
        "INSERT INTO lawyer_profiles (user_id, geohash, practicing_since)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE
            SET geohash = CASE WHEN $4 THEN EXCLUDED.geohash ELSE lawyer_profiles.geohash END,
                practicing_since = CASE WHEN $5 THEN EXCLUDED.practicing_since
                                        ELSE lawyer_profiles.practicing_since END,
                updated_at = now()",
    )
    .bind(claims.user_id)
    .bind(&geohash)
    .bind(practicing_since)
    .bind(set_geohash)
    .bind(set_year)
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

    fn parse(json: &str) -> PracticeDetailsBody {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn a_missing_field_is_none_and_null_is_some_none() {
        let body = parse("{}");
        assert_eq!((body.geohash, body.practicing_since), (None, None));

        let body = parse(r#"{"geohash": null, "practicing_since": null}"#);
        assert_eq!(
            (body.geohash, body.practicing_since),
            (Some(None), Some(None))
        );

        let body = parse(r#"{"geohash": "wdw4dg", "practicing_since": 2014}"#);
        assert_eq!(
            (body.geohash, body.practicing_since),
            (Some(Some("wdw4dg".to_string())), Some(Some(2014)))
        );
    }

    #[test]
    fn geohash_is_trimmed_and_lowercased() {
        assert_eq!(
            clean_geohash(Some(" WDW4dg ")).unwrap().as_deref(),
            Some("wdw4dg")
        );
    }

    #[test]
    fn blank_or_missing_geohash_clears_it() {
        assert_eq!(clean_geohash(None).unwrap(), None);
        assert_eq!(clean_geohash(Some("   ")).unwrap(), None);
    }

    #[test]
    fn geohash_rejects_bad_characters_and_over_twelve() {
        assert!(clean_geohash(Some("wdw4dgwdw4dgw")).is_err());
        assert!(clean_geohash(Some("wdw4da")).is_err());
        assert!(clean_geohash(Some("wdw 4dg")).is_err());
        assert!(clean_geohash(Some("wdw4dg; DROP")).is_err());
    }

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
