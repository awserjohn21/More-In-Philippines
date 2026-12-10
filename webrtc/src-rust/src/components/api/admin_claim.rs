//! Lets the first admin of a newly installed site become its Host with the one-time link the
//! installer printed. The link fails when it was mistyped, has expired, or an admin already exists.
//! This runs when the user opens the claim link and presses Continue; they would report "this
//! claim link is not valid", "has expired" or "this site already has an admin".

use actix_web::{web, HttpResponse};
use nostr_sdk::prelude::*;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use tracing::{info, warn};

use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};

/// The installer's settings: the SHA-256 (hex) of the code and when it stops working (Unix
/// seconds). Read once at start; `install.sh --new-claim-link` restarts the backend.
#[derive(Clone, Default)]
pub struct AdminClaimConfig {
    pub code_sha256: Option<String>,
    pub expires_at: Option<String>,
}

impl AdminClaimConfig {
    pub fn from_env() -> Self {
        let get = |k: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty());
        Self {
            code_sha256: get("ADMIN_CLAIM_CODE_SHA256"),
            expires_at: get("ADMIN_CLAIM_EXPIRES_AT"),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ClaimError {
    NotConfigured,
    Invalid,
    Expired,
}

impl From<ClaimError> for ApiError {
    fn from(e: ClaimError) -> Self {
        let (status, code, message) = match e {
            ClaimError::NotConfigured => (
                actix_web::http::StatusCode::NOT_FOUND,
                "CLAIM_NOT_CONFIGURED",
                "This site has no admin claim link.",
            ),
            ClaimError::Invalid => (
                actix_web::http::StatusCode::FORBIDDEN,
                "CLAIM_CODE_INVALID",
                "This claim link is not valid. Check that it was copied whole.",
            ),
            ClaimError::Expired => (
                actix_web::http::StatusCode::GONE,
                "CLAIM_CODE_EXPIRED",
                "This claim link has expired. Ask whoever installed MoreInLaw for a new one.",
            ),
        };
        ApiError::Coded {
            status,
            code,
            message: message.into(),
        }
    }
}

fn already_claimed() -> ApiError {
    ApiError::ConflictWithCode(
        "This site already has an admin.".into(),
        "ADMIN_ALREADY_CLAIMED",
    )
}

/// The installer hashes the 16 characters without dashes, upper case.
pub fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(|c| !matches!(c, '-' | ' '))
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Whether `code` opens the claim at `now`. Expiry is checked first, so an admin holding an old
/// link is told it expired rather than that it is wrong.
pub fn check_claim(code: &str, config: &AdminClaimConfig, now: i64) -> Result<(), ClaimError> {
    let (Some(hash_hex), Some(expires_at)) = (&config.code_sha256, &config.expires_at) else {
        return Err(ClaimError::NotConfigured);
    };
    // Half-written settings must close the claim, never open it to any code.
    let expected = match hex::decode(hash_hex.trim()) {
        Ok(bytes) if bytes.len() == 32 => bytes,
        _ => {
            warn!("[ADMIN_CLAIM] ADMIN_CLAIM_CODE_SHA256 is not 64 hex characters; claim closed");
            return Err(ClaimError::NotConfigured);
        }
    };
    let Ok(expires_at) = expires_at.trim().parse::<i64>() else {
        warn!("[ADMIN_CLAIM] ADMIN_CLAIM_EXPIRES_AT is not a Unix time; claim closed");
        return Err(ClaimError::NotConfigured);
    };
    if now >= expires_at {
        return Err(ClaimError::Expired);
    }
    let actual = Sha256::digest(normalize_code(code).as_bytes());
    // Constant time, so response timing tells a guesser nothing about how close a code was.
    let diff = actual
        .iter()
        .zip(expected.iter())
        .fold(0u8, |acc, (a, b)| acc | (a ^ b));
    if diff == 0 {
        Ok(())
    } else {
        Err(ClaimError::Invalid)
    }
}

/// Advisory-lock key for the claim, so two people opening the link at once cannot both pass
/// the "no admin yet" check. Any constant no other code uses.
const CLAIM_LOCK_KEY: i64 = 0x4d49_4c43_4c41_494d;

/// Makes `npub` the Host inside the caller's transaction, unless a Host already exists.
pub async fn claim_host_in(conn: &mut PgConnection, npub: &str) -> Result<(), ApiError> {
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(CLAIM_LOCK_KEY)
        .execute(&mut *conn)
        .await?;
    let hosts: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE role = 'host'")
        .fetch_one(&mut *conn)
        .await?;
    if hosts > 0 {
        return Err(already_claimed());
    }
    // The same upsert as the first-boot bootstrap (super_admin_bootstrap.rs).
    sqlx::query(
        "INSERT INTO users (npub, role) VALUES ($1, 'host')
         ON CONFLICT (npub) DO UPDATE SET role = 'host'",
    )
    .bind(npub)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

async fn host_exists(pool: &PgPool) -> Result<bool, ApiError> {
    let hosts: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE role = 'host'")
        .fetch_one(pool)
        .await?;
    Ok(hosts > 0)
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[derive(Deserialize)]
pub struct ClaimStatusQuery {
    pub code: String,
}

/// GET /api/admin-claim/status?code=… — whether the link still works, before the page makes a
/// key the admin would then have nowhere to use.
pub async fn admin_claim_status(
    pool: web::Data<PgPool>,
    config: web::Data<AdminClaimConfig>,
    query: web::Query<ClaimStatusQuery>,
) -> Result<HttpResponse, ApiError> {
    check_claim(&query.code, &config, now())?;
    if host_exists(pool.get_ref()).await? {
        return Err(already_claimed());
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "state": "open" })))
}

#[derive(Deserialize)]
pub struct RedeemClaimRequest {
    pub code: String,
    pub npub: String,
}

/// POST /api/admin-claim/redeem — makes the npub the Host. No session is issued: the code
/// proves nothing about who holds the key, so the browser signs in the usual way afterwards.
pub async fn redeem_admin_claim(
    pool: web::Data<PgPool>,
    config: web::Data<AdminClaimConfig>,
    body: web::Json<RedeemClaimRequest>,
) -> Result<HttpResponse, ApiError> {
    let npub = body.npub.trim();
    if PublicKey::from_bech32(npub).is_err() {
        return Err(ApiError::BadRequest(
            "That is not a valid npub.".to_string(),
        ));
    }
    check_claim(&body.code, &config, now())?;

    let mut tx = pool.begin().await?;
    claim_host_in(&mut tx, npub).await?;
    tx.commit().await?;
    info!(npub = %npub, "[ADMIN_CLAIM] host claimed");

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.host_claimed",
            severity: "info",
            actor_user_id: None,
            actor_npub: Some(npub),
            actor_role: Some("host"),
            message: "First Host admin claimed with the one-time link",
            details: None,
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "npub": npub })))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "7KQ9-XM2P-4VRT-LW8N";
    const NOW: i64 = 1_800_000_000;

    fn config_for(code: &str, expires_at: i64) -> AdminClaimConfig {
        let hash = hex::encode(Sha256::digest(normalize_code(code).as_bytes()));
        AdminClaimConfig {
            code_sha256: Some(hash),
            expires_at: Some(expires_at.to_string()),
        }
    }

    #[test]
    fn the_printed_code_opens_the_claim() {
        assert_eq!(check_claim(CODE, &config_for(CODE, NOW + 60), NOW), Ok(()));
    }

    #[test]
    fn the_code_is_accepted_without_dashes_and_in_lower_case() {
        let config = config_for(CODE, NOW + 60);
        assert_eq!(check_claim("7kq9xm2p4vrtlw8n", &config, NOW), Ok(()));
    }

    #[test]
    fn another_code_is_refused() {
        let config = config_for(CODE, NOW + 60);
        assert_eq!(
            check_claim("7KQ9-XM2P-4VRT-LW8M", &config, NOW),
            Err(ClaimError::Invalid)
        );
        assert_eq!(check_claim("", &config, NOW), Err(ClaimError::Invalid));
    }

    #[test]
    fn an_expired_code_says_expired_even_when_right() {
        let config = config_for(CODE, NOW);
        assert_eq!(check_claim(CODE, &config, NOW), Err(ClaimError::Expired));
    }

    #[test]
    fn no_settings_means_no_claim() {
        assert_eq!(
            check_claim(CODE, &AdminClaimConfig::default(), NOW),
            Err(ClaimError::NotConfigured)
        );
    }

    #[test]
    fn malformed_settings_mean_no_claim_rather_than_an_open_door() {
        let mut config = config_for(CODE, NOW + 60);
        config.code_sha256 = Some("not-hex".into());
        assert_eq!(
            check_claim(CODE, &config, NOW),
            Err(ClaimError::NotConfigured)
        );
        let mut config = config_for(CODE, NOW + 60);
        config.expires_at = Some("tomorrow".into());
        assert_eq!(
            check_claim(CODE, &config, NOW),
            Err(ClaimError::NotConfigured)
        );
    }

    #[test]
    fn errors_carry_the_codes_the_page_reads() {
        let code = |e: ClaimError| match ApiError::from(e) {
            ApiError::Coded { code, .. } => code,
            _ => "other",
        };
        assert_eq!(code(ClaimError::NotConfigured), "CLAIM_NOT_CONFIGURED");
        assert_eq!(code(ClaimError::Invalid), "CLAIM_CODE_INVALID");
        assert_eq!(code(ClaimError::Expired), "CLAIM_CODE_EXPIRED");
    }

    // Against a real database, rolled back: `DATABASE_URL=… cargo test --bins admin_claim -- --ignored`.
    // Existing Hosts are turned into clients inside the transaction to stand in for a fresh site.
    async fn local_tx() -> sqlx::Transaction<'static, sqlx::Postgres> {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL for the ignored DB tests");
        let pool = PgPool::connect(&url).await.expect("connect");
        pool.begin().await.expect("begin")
    }

    fn fresh_npub() -> String {
        Keys::generate().public_key().to_bech32().unwrap()
    }

    #[actix_web::test]
    #[ignore]
    async fn the_first_claim_makes_a_host_and_a_second_is_refused() {
        let mut tx = local_tx().await;
        let npub = fresh_npub();
        sqlx::query("UPDATE users SET role = 'client' WHERE role = 'host'")
            .execute(&mut *tx)
            .await
            .unwrap();
        claim_host_in(&mut tx, &npub).await.expect("first claim");
        let role: String = sqlx::query_scalar("SELECT role FROM users WHERE npub = $1")
            .bind(&npub)
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(role, "host");
        let second = claim_host_in(&mut tx, &fresh_npub()).await;
        assert!(matches!(
            second,
            Err(ApiError::ConflictWithCode(_, "ADMIN_ALREADY_CLAIMED"))
        ));
        tx.rollback().await.unwrap();
    }

    #[actix_web::test]
    #[ignore]
    async fn a_site_that_already_has_a_host_cannot_be_claimed() {
        let mut tx = local_tx().await;
        sqlx::query("INSERT INTO users (npub, role) VALUES ($1, 'host') ON CONFLICT (npub) DO UPDATE SET role = 'host'")
            .bind(fresh_npub())
            .execute(&mut *tx)
            .await
            .unwrap();
        let result = claim_host_in(&mut tx, &fresh_npub()).await;
        assert!(matches!(
            result,
            Err(ApiError::ConflictWithCode(_, "ADMIN_ALREADY_CLAIMED"))
        ));
        tx.rollback().await.unwrap();
    }
}
