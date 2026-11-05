use std::env;
use tracing::warn;

use actix_web::HttpRequest;
use jsonwebtoken::{decode, DecodingKey, Validation};

use serde::{Deserialize, Serialize};

use crate::errors::AppError;

pub fn decode_access_token(token: &str) -> Result<Claims, jsonwebtoken::errors::Error> {
    let secret = env::var("JWT_SECRET").unwrap_or_else(|_| {
        warn!("[AUTH] JWT_SECRET not set, using fallback secret");
        "secret".into()
    });
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map(|data| data.claims)
}

/// Extracts and validates the bearer token from an incoming request's `Authorization`
/// header. Mirrors the main crate's `check_auth_bearer`
/// (`src/components/authentication/global_auth.rs`) so both services enforce the same
/// JWT contract against the shared `JWT_SECRET`.
pub fn check_auth_bearer(req: &HttpRequest) -> Result<Claims, AppError> {
    let auth_header = req
        .headers()
        .get("Authorization")
        .and_then(|h| h.to_str().ok())
        .ok_or_else(|| AppError::Unauthorized("missing Authorization header".into()))?;
    if !auth_header.to_lowercase().starts_with("bearer ") {
        return Err(AppError::Unauthorized(
            "Authorization header must be a Bearer token".into(),
        ));
    }

    let token = auth_header[7..].trim();
    let claims = decode_access_token(token).map_err(|e| {
        warn!(error = ?e, "[AUTH] paywall bearer token validation failed");
        AppError::Unauthorized("invalid or expired token".into())
    })?;
    // A guest-link session exists only for one video room; nothing here is for it.
    if claims.role == "guest" {
        return Err(AppError::Unauthorized("guests cannot use payments".into()));
    }
    Ok(claims)
}

/// JWT Claims structure representing the token payload.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Claims {
    /// Subject (usually the user's npub or unique identifier).
    pub sub: String,
    /// Internal database ID of the user.
    pub user_id: i32,
    /// User role (e.g., "user", "lawyer").
    pub role: String,
    /// Type of token ("access" or "refresh").
    pub token_type: String,
    /// Unique identifier for the token.
    pub jti: Option<String>,
    /// Whether the subject is the Head Tech Admin. Defaults to `false` on deserialization
    /// so tokens issued before this field existed still decode.
    #[serde(default)]
    pub is_head: bool,
    /// Snapshot of `users.approval_status` ('pending' | 'approved' | 'rejected') at the
    /// time the token was minted. This is advisory, not a security boundary: it can go
    /// stale between issuance and expiry if approval changes mid-session. Only
    /// `verify_bearer` (frontend routing hint) and `refresh_token` (refreshed on rotation)
    /// read it — protected lawyer endpoints still gate through
    /// `require_approved_lawyer_role`'s live DB check. Defaults to `"approved"` so tokens
    /// issued before this field existed still decode.
    #[serde(default = "default_claims_approval_status")]
    pub approval_status: String,
    /// Expiration time as a Unix timestamp.
    pub exp: usize,
}

/// Default for `Claims.approval_status` when decoding a token minted before the field
/// existed. `"approved"` avoids force-logging-out every existing session on deploy.
fn default_claims_approval_status() -> String {
    "approved".to_string()
}
