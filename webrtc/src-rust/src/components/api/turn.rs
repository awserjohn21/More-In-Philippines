//! Short-lived TURN relay credentials for the video room.
//!
//! Two participants who can't find a direct path to each other — most often one on mobile data
//! behind Carrier-Grade NAT — need a relay to carry their media. The relay (coturn) won't accept
//! anyone who can't prove they're allowed, and this is where that proof is minted.
//!
//! # Why not just put a password in the frontend
//!
//! Because there is no such thing as a secret in a frontend. `VITE_*` variables are compiled into
//! the JavaScript bundle every visitor downloads, so a fixed relay password is a public one — and
//! GCP bills egress by the gigabyte, which makes an open relay an uncapped invoice rather than
//! merely an embarrassment. So the secret stays here, and the browser gets a derived credential
//! that stops working on its own.
//!
//! # The scheme
//!
//! coturn's `use-auth-secret` mode (the TURN REST API, `draft-uberti-behave-turn-rest`):
//!
//! ```text
//! username   = "<unix-expiry>:<user-id>"
//! credential = base64(HMAC_SHA1(username, TURN_SHARED_SECRET))
//! ```
//!
//! coturn recomputes the same HMAC from the username it receives and compares. It also reads the
//! expiry out of the username and refuses anything past it — **verified against coturn 4.6.3**,
//! along with the digest being SHA1 rather than SHA256 (the upstream docs say only "hmac"). That
//! server-side expiry check is the entire security argument for this endpoint: a credential
//! scraped out of a browser stops working by itself, with nothing to revoke.
//!
//! Binding `user_id` into the username costs nothing and makes coturn's own logs attributable, so
//! a relay being abused can be traced to an account rather than just an IP.
//!
//! # Scope: per user, not per room
//!
//! Deliberate, and the frontend depends on it — `iceServers.ts` caches one credential per signed-in
//! user, not per room. Making these room-scoped would silently break that cache the moment someone
//! leaves one room and joins another in the same tab. It would also buy nothing: coturn never
//! inspects the part of the username after the colon, so room scoping is only real if the server
//! keeps per-room secrets, which it does not.
//!
//! # Known limitation
//!
//! Any caller holding a valid JWT can mint credentials without limit. They're TTL-bound here and
//! quota-bound at coturn (`user-quota` / `total-quota` in `coturn/turnserver.conf`), so the blast
//! radius is a bounded amount of relayed bandwidth rather than open-ended access. No rate limiter
//! in this pass; revisit if the relay is ever exposed to untrusted signups.

use actix_web::middleware::from_fn;
use actix_web::{web, HttpResponse};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use hmac::{Hmac, Mac};
use serde::Serialize;
use sha1::Sha1;
use std::time::{SystemTime, UNIX_EPOCH};
use tracing::{error, warn};

use crate::components::authentication::global_auth::bearer_auth_middleware;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

type HmacSha1 = Hmac<Sha1>;

/// Registers `GET /api/turn_credentials` onto the `/api` scope.
///
/// # Why `.configure()` and not another `.service()` in main.rs
///
/// `main.rs` chains ~170 `.service()`/`.route()` calls, each of which nests the scope's generic
/// type one level deeper, and the whole thing sits inside the `#[actix_web::main]` macro
/// expansion. Adding one more link tipped rustc's macro expander past its recursion limit:
/// the compiler itself died with SIGSEGV in `PlaceholderExpander::flat_map_item`, reproducibly,
/// on an otherwise valid program.
///
/// `Scope::configure` takes `self` and returns `Self` — the same type, not a deeper one — so it
/// registers routes without growing that type at all. Prefer this shape for anything new here.
/// If you find yourself adding a plain `.service()` to that chain and the compiler segfaults,
/// this is why, and this is the fix.
///
/// Bearer auth, no role guard: every role that can be in a room is a legitimate caller, and the
/// handler is self-scoped — it mints for `claims.user_id` and nothing else, so there is no object
/// to authorize against.
pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/turn_credentials")
            .wrap(from_fn(bearer_auth_middleware))
            .route(web::get().to(get_turn_credentials)),
    );
}

/// One hour. Long enough that a normal call never renews mid-session, short enough that a scraped
/// credential is worth little. The frontend refreshes well before this — see `EXPIRY_SKEW_MS`.
const DEFAULT_TTL_SECS: u64 = 3600;

/// Answer for `GET /api/turn_credentials`.
///
/// `uris` empty means "no relay is configured here", which is a normal state (dev machines, CI),
/// not an error — see the handler docs.
#[derive(Serialize)]
pub struct TurnCredentialsResponse {
    uris: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    credential: Option<String>,
    /// Seconds from now, not an absolute time: the client's clock may be wrong, and it only ever
    /// needs the duration to schedule its own refresh.
    ttl: u64,
}

/// Reads `TURN_TTL_SECS`, falling back to an hour on absent or nonsense values.
fn ttl_secs() -> u64 {
    std::env::var("TURN_TTL_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(DEFAULT_TTL_SECS)
}

/// Splits `TURN_URIS` on commas, trimming and dropping blanks.
fn configured_uris() -> Vec<String> {
    std::env::var("TURN_URIS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Derives one time-limited credential pair. Separated from the handler so it is directly
/// testable without an HTTP request or a JWT.
///
/// `HmacSha1::new_from_slice` is documented as accepting a key of any length, so the `expect` is
/// unreachable rather than a lurking panic.
fn mint(secret: &str, user_id: i32, ttl: u64, now: u64) -> (String, String) {
    // `ttl_secs()` only rejects zero, not an absurdly large `TURN_TTL_SECS` (operator error, not
    // attacker input). Plain `+` would panic in debug and silently wrap to a past timestamp in
    // release, instantly rejecting every minted credential. Saturating just clamps to a
    // timestamp coturn will treat as "far future" instead.
    let username = format!("{}:{}", now.saturating_add(ttl), user_id);
    let mut mac =
        HmacSha1::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any length");
    mac.update(username.as_bytes());
    let credential = BASE64.encode(mac.finalize().into_bytes());
    (username, credential)
}

/// GET /api/turn_credentials
///
/// **Answers 200 for every outcome**, including "no relay configured". That mirrors
/// `get_room_access`'s reasoning: the caller must be able to distinguish a deliberate absence from
/// a breakage, and reserving non-2xx for the latter makes that unambiguous. The frontend's
/// fallback for an empty list is to carry on with STUN only — exactly today's behaviour — so a
/// relay that isn't there must never be the thing that fails a call.
///
/// Unconfigured is the normal state for local development and CI, which have no relay and need
/// none. The same self-disabling posture the GitHub issue outbox worker uses.
///
/// Bearer auth, no role guard: every role that can be in a room is a legitimate caller.
pub async fn get_turn_credentials(claims: Claims) -> Result<HttpResponse, ApiError> {
    let uris = configured_uris();
    let secret = std::env::var("TURN_SHARED_SECRET").unwrap_or_default();

    if uris.is_empty() || secret.is_empty() {
        // Not an error, but worth one line at startup-ish volume: a deployment that *meant* to
        // have a relay and silently doesn't is otherwise only visible as calls failing for the
        // subset of users who needed one.
        warn!(
            user_id = claims.user_id,
            has_uris = !uris.is_empty(),
            has_secret = !secret.is_empty(),
            "[turn] no relay configured — answering STUN-only"
        );
        return Ok(HttpResponse::Ok().json(TurnCredentialsResponse {
            uris: Vec::new(),
            username: None,
            credential: None,
            ttl: 0,
        }));
    }

    let now = match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_secs(),
        Err(e) => {
            // Only reachable if the system clock is before 1970. coturn would reject whatever we
            // derived anyway, so fail here with something legible rather than emit a credential
            // that cannot work.
            error!("[turn] system clock is before the unix epoch: {e}");
            return Err(ApiError::Internal("Server clock error".into()));
        }
    };

    let ttl = ttl_secs();
    let (username, credential) = mint(&secret, claims.user_id, ttl, now);

    Ok(HttpResponse::Ok().json(TurnCredentialsResponse {
        uris,
        username: Some(username),
        credential: Some(credential),
        ttl,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The exact pair below was accepted by a live coturn 4.6.3 running the repo's
    /// `coturn/turnserver.conf`. It pins the wire format — digest, encoding and username shape —
    /// so a well-meaning change to any of the three fails here instead of in the field, where it
    /// would surface only as relayed calls quietly not connecting.
    #[test]
    fn credential_matches_coturn_rest_scheme() {
        let (username, credential) = mint("deadbeefsecret", 42, 3600, 1_789_526_390);
        assert_eq!(username, "1789529990:42");
        assert_eq!(credential, "p7Zgc3UIiz3frugKFFoiJx1BLOU=");
    }

    #[test]
    fn username_encodes_expiry_and_user() {
        let (username, _) = mint("s", 7, 600, 1_000_000);
        assert_eq!(username, "1000600:7");
    }

    /// Different secrets must not collide — the whole scheme rests on coturn being unable to
    /// recompute the HMAC without the shared secret.
    #[test]
    fn credential_depends_on_secret() {
        let (_, a) = mint("secret-a", 1, 60, 100);
        let (_, b) = mint("secret-b", 1, 60, 100);
        assert_ne!(a, b);
    }

    /// `TURN_TTL_SECS` is operator-supplied and `ttl_secs()` only rejects zero, so a bogus huge
    /// value must not panic (debug) or wrap to a past expiry (release) — both would reject
    /// every credential coturn is handed.
    #[test]
    fn absurd_ttl_saturates_instead_of_overflowing() {
        let (username, _) = mint("s", 1, u64::MAX, u64::MAX);
        assert_eq!(username, format!("{}:1", u64::MAX));
    }
}
