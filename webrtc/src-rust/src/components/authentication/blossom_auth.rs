//! BUD-01/02/06/11 authorization for the Blossom endpoints (AD-101 M5).
//!
//! Distinct from `global_auth`'s JWT bearer scheme: Blossom clients authenticate per-request
//! with a signed kind-24242 Nostr event carried in the `Authorization` header, not a JWT. There
//! is no `bearer_auth_middleware` wrapping these routes -- each handler calls
//! [`authorize_blossom_request`] directly, since upload/preflight/mirror only need "is this a
//! known user", while `GET` additionally needs the conversation-scoped check (`api/blossom.rs`).

use actix_web::HttpRequest;
use base64::Engine;
use std::str::FromStr;

use crate::components::authentication::global_auth::verify_signature;
use crate::components::errors::ApiError;
use crate::components::structs::auth::NostrEventPayload;

/// A verified Blossom auth event, resolved to one of our own users.
pub struct BlossomAuth {
    pub user_id: i32,
    /// The signed event's tags, so callers can pull out request-specific ones (e.g. the `p`
    /// tag on upload, carrying the conversation peer) without re-parsing the header.
    pub tags: Vec<Vec<String>>,
}

#[derive(serde::Deserialize)]
struct SignedNostrAuthEvent {
    kind: u32,
    created_at: u64,
    tags: Vec<Vec<String>>,
    content: String,
    pubkey: String,
    sig: String,
}

/// Reads the first value of the first tag named `name`, e.g. `tag_value(tags, "x")` for an
/// `["x", "<sha256>"]` tag. Public so `api/blossom.rs` can pull request-specific tags (the `p`
/// tag on upload, the `x` tag on a mirror where auth didn't check it) without re-parsing.
pub fn tag_value<'a>(tags: &'a [Vec<String>], name: &str) -> Option<&'a str> {
    tags.iter()
        .find(|t| t.first().map(String::as_str) == Some(name))
        .and_then(|t| t.get(1))
        .map(String::as_str)
}

/// Converts a hex Nostr pubkey (as carried in an event's `pubkey` field, or a `p` tag) to its
/// bech32 `npub1...` form, matching what's stored in `users.npub`.
pub fn hex_pubkey_to_npub(hex: &str) -> Result<String, ApiError> {
    use nostr::nips::nip19::ToBech32;
    nostr::PublicKey::from_str(hex)
        .map_err(|_| ApiError::BadRequest("Invalid Nostr pubkey".into()))?
        .to_bech32()
        .map_err(|_| ApiError::Internal("Failed to encode pubkey as npub".into()))
}

/// Parses, verifies, and BUD-11-validates the `Authorization` header, then resolves the signing
/// pubkey to a known MIL - Online user.
///
/// - `expected_verb` is the value the event's `t` tag must carry (`"upload"`, `"get"`, or the
///   `"upload"` verb again for a mirror -- BUD-04 mirror auth reuses the same upload-scoped
///   token per this plan's design, since the token was minted for the same underlying blob).
/// - `expected_hash`, if given, is the ciphertext sha256 the `x` tag must match. Required for
///   upload/get; the mirror handler also passes it once it knows the fetched bytes' hash.
/// - `our_host` is this server's own `host` (matching the client's `.host`-based `server` tag,
///   including a non-default dev port -- see `blossomAuth.ts` on the frontend).
pub async fn authorize_blossom_request(
    req: &HttpRequest,
    pool: &sqlx::PgPool,
    expected_verb: &str,
    expected_hash: Option<&str>,
    our_host: &str,
) -> Result<BlossomAuth, ApiError> {
    let header = req
        .headers()
        .get("Authorization")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::Unauthorized("Missing Authorization header".into()))?;

    let token = header.strip_prefix("Nostr ").ok_or_else(|| {
        ApiError::Unauthorized("Authorization header must be 'Nostr <token>'".into())
    })?;

    // Accept both plain and URL-safe base64 -- clients may emit either.
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(token)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(token))
        .map_err(|_| ApiError::Unauthorized("Malformed Blossom authorization token".into()))?;

    let event: SignedNostrAuthEvent = serde_json::from_slice(&decoded)
        .map_err(|_| ApiError::Unauthorized("Malformed Blossom authorization event".into()))?;

    if event.kind != 24242 {
        return Err(ApiError::Unauthorized(
            "Blossom auth event must be kind 24242".into(),
        ));
    }

    let now = chrono::Utc::now().timestamp() as u64;
    // Small clock-skew allowance rather than a strict `created_at <= now`.
    if event.created_at > now + 60 {
        return Err(ApiError::Unauthorized(
            "Blossom auth event created_at is in the future".into(),
        ));
    }

    let expiration: u64 = tag_value(&event.tags, "expiration")
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| {
            ApiError::Unauthorized("Blossom auth event missing expiration tag".into())
        })?;
    if expiration <= now {
        return Err(ApiError::Unauthorized(
            "Blossom auth event has expired".into(),
        ));
    }

    let t = tag_value(&event.tags, "t")
        .ok_or_else(|| ApiError::Unauthorized("Blossom auth event missing t tag".into()))?;
    if t != expected_verb {
        return Err(ApiError::Unauthorized(format!(
            "Blossom auth event t tag ({t}) does not match this endpoint ({expected_verb})"
        )));
    }

    if let Some(expected_hash) = expected_hash {
        let x = tag_value(&event.tags, "x")
            .ok_or_else(|| ApiError::Unauthorized("Blossom auth event missing x tag".into()))?;
        if !x.eq_ignore_ascii_case(expected_hash) {
            return Err(ApiError::Unauthorized(
                "Blossom auth event x tag does not match the request".into(),
            ));
        }
    }

    // Per-blob grant only -- deliberately not accepting BUD-11's server-wide grant, which would
    // hand out a token good for every blob on this host until it expires.
    let server = tag_value(&event.tags, "server")
        .ok_or_else(|| ApiError::Unauthorized("Blossom auth event missing server tag".into()))?;
    if !server.eq_ignore_ascii_case(our_host) {
        return Err(ApiError::Unauthorized(
            "Blossom auth event server tag does not match this host".into(),
        ));
    }

    let payload = NostrEventPayload {
        kind: event.kind,
        created_at: event.created_at,
        tags: event.tags.clone(),
        content: event.content.clone(),
        pubkey: event.pubkey.clone(),
    };

    if !verify_signature(&payload, &event.sig) {
        return Err(ApiError::Unauthorized(
            "Blossom auth event signature is invalid".into(),
        ));
    }

    let npub = hex_pubkey_to_npub(&event.pubkey)
        .map_err(|_| ApiError::Unauthorized("Blossom auth event has an invalid pubkey".into()))?;

    let user = sqlx::query!("SELECT id FROM users WHERE npub = $1", npub)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| ApiError::Unauthorized("Unknown MIL - Online user".into()))?;

    tracing::info!(user_id = user.id, npub = %npub, verb = %expected_verb, "[blossom] request authorized");

    Ok(BlossomAuth {
        user_id: user.id,
        tags: event.tags,
    })
}
