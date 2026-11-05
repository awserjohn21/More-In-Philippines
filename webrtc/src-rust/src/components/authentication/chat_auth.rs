//! Authorization for 1:1 chat (`/api/chat/*` and the `/ws/dm/{peer_npub}` upgrade).
//!
//! Chat is deliberately *not* covered by `require_approved_lawyer_role`: clients are
//! the other half of every conversation, so a lawyer-only guard would lock out every
//! client caller (`Client/Calendar/calendar.tsx` posts to `/api/chat/send` when booking).
//!
//! Two rules. [`chat_party_of`] says who may chat at all, applied to **both** ends: the
//! caller (via [`chat_access_allowed`]) and the peer (via [`resolve_chat_peer`]).
//! [`chat_pair_allowed`] says which pairs may: lawyer with lawyer or client, never client with
//! client. A client refused by a client sees the same message as any other refusal.

use actix_web::{http::StatusCode, web, HttpMessage};
use sqlx::PgPool;
use tracing::{error, warn};

use crate::components::authentication::global_auth::error_response;
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// What an account is, for chat purposes. `None` from [`chat_party_of`] means "may not chat".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatParty {
    Client,
    Lawyer,
}

/// The chat eligibility rule, read from the `users` row rather than the token.
///
/// The token's role can't be trusted for this on its own: every account "holds" the client
/// role (`unified_auth.rs`'s `holds_role`), so a rejected lawyer can log in through the legacy
/// client endpoint and present a `client` token. And `Claims` carries no deactivation, so a
/// suspended account's token keeps working until it expires -- the same reason
/// `room_auth::room_access` checks `deactivated_at` live.
///
/// - deactivated -> no
/// - approved lawyer -> `Lawyer`, checked before the staff flags so an approved lawyer who is
///   also staff keeps lawyer chat, as a `lawyer` token already gave them
/// - super admin / paralegal -> no; no staff persona has chat UI
/// - pending or rejected lawyer -> no
/// - anyone else -> `Client`
pub fn chat_party_of(
    active: bool,
    is_lawyer: bool,
    approval_status: &str,
    is_super_admin: bool,
    is_paralegal: bool,
) -> Option<ChatParty> {
    if !active {
        None
    } else if is_lawyer && approval_status == "approved" {
        Some(ChatParty::Lawyer)
    } else if is_super_admin || is_paralegal || is_lawyer {
        None
    } else {
        Some(ChatParty::Client)
    }
}

/// Lawyers may chat with lawyers and clients; clients only with lawyers.
pub fn chat_pair_allowed(a: ChatParty, b: ChatParty) -> bool {
    a == ChatParty::Lawyer || b == ChatParty::Lawyer
}

/// [`chat_party_of`] for a user id. A missing row is `None`: a deleted account may not chat.
pub async fn chat_party(pool: &PgPool, user_id: i32) -> Result<Option<ChatParty>, sqlx::Error> {
    let row = sqlx::query!(
        r#"SELECT u.id, u.deactivated_at IS NULL AS "active!", u.role = 'lawyer' AS "is_lawyer!",
                  aa.approval_status AS "approval_status!",
                  u.role = 'host' AS "is_super_admin!",
                  u.role IN ('paralegal', 'tech') AS "is_paralegal!"
           FROM users u JOIN account_approval aa ON aa.user_id = u.id
           WHERE u.id = $1"#,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.and_then(|r| {
        chat_party_of(
            r.active,
            r.is_lawyer,
            &r.approval_status,
            r.is_super_admin,
            r.is_paralegal,
        )
    }))
}

/// Shared chat access policy for the *caller*, in one place because two very different call
/// sites need it: the `require_chat_participant` middleware below, and `ws_dm`, which is a
/// plain handler performing a WebSocket upgrade and so can't be wrapped by scope middleware.
///
/// The token's role must be `client` or `lawyer` (no other persona has chat UI), and the
/// account itself must pass [`chat_party_of`].
///
/// `Ok(false)` means "definitively not allowed"; `Err` means "couldn't determine". Callers
/// must map those to 403 and 500 respectively — never treat a DB failure as a decision.
pub async fn chat_access_allowed(pool: &PgPool, claims: &Claims) -> Result<bool, sqlx::Error> {
    if !matches!(claims.role.as_str(), "client" | "lawyer") {
        return Ok(false);
    }
    Ok(chat_party(pool, claims.user_id).await?.is_some())
}

/// Resolves the *peer* of a conversation the caller is opening or messaging, and enforces
/// both rules on the pair. Every path that can create a conversation goes through this.
///
/// An unknown npub, an ineligible one and a refused pair get the same 403 on purpose:
/// answering differently would let anyone probe which npubs have accounts, or which are
/// clients. The real reason is logged server-side only.
pub async fn resolve_chat_peer(
    pool: &PgPool,
    caller_id: i32,
    peer_npub: &str,
) -> Result<i32, ApiError> {
    let row = sqlx::query!(
        r#"SELECT u.id, u.deactivated_at IS NULL AS "active!", u.role = 'lawyer' AS "is_lawyer!",
                  aa.approval_status AS "approval_status!",
                  u.role = 'host' AS "is_super_admin!",
                  u.role IN ('paralegal', 'tech') AS "is_paralegal!"
           FROM users u JOIN account_approval aa ON aa.user_id = u.id
           WHERE u.npub = $1"#,
        peer_npub
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[chat] peer lookup failed");
        ApiError::Db(e)
    })?;

    let denied = || ApiError::Forbidden("You can't start a conversation with this account.".into());

    let Some(peer) = row else {
        warn!(caller_id, "[chat] peer denied: no account with that npub");
        return Err(denied());
    };
    if peer.id == caller_id {
        return Err(ApiError::BadRequest(
            "Cannot open a conversation with yourself.".to_string(),
        ));
    }
    let Some(peer_party) = chat_party_of(
        peer.active,
        peer.is_lawyer,
        &peer.approval_status,
        peer.is_super_admin,
        peer.is_paralegal,
    ) else {
        warn!(
            caller_id,
            peer_id = peer.id,
            active = peer.active,
            is_lawyer = peer.is_lawyer,
            approval_status = %peer.approval_status,
            "[chat] peer denied: account is not eligible for chat"
        );
        return Err(denied());
    };
    let caller_party = chat_party(pool, caller_id).await.map_err(|e| {
        error!(error = ?e, caller_id, "[chat] caller lookup failed");
        ApiError::Db(e)
    })?;
    if !caller_party.is_some_and(|c| chat_pair_allowed(c, peer_party)) {
        warn!(
            caller_id,
            peer_id = peer.id,
            ?caller_party,
            ?peer_party,
            "[chat] peer denied: this pair may not chat"
        );
        return Err(denied());
    }
    Ok(peer.id)
}

/// `middleware::from_fn` guard for the `/api/chat` scope.
///
/// Must be registered *before* `bearer_auth_middleware` in `.wrap()` order — actix runs
/// middleware in reverse-registration order, so
/// `.wrap(from_fn(require_chat_participant)).wrap(from_fn(bearer_auth_middleware))`
/// ensures bearer auth has populated `Claims` before this runs.
///
/// Proves only that the caller is entitled to *use* chat, not that they belong to the
/// conversation named in the path — handlers still bind membership themselves (see
/// `ensure_participant` in `api/chat.rs`).
pub async fn require_chat_participant(
    req: actix_web::dev::ServiceRequest,
    next: actix_web::middleware::Next<impl actix_web::body::MessageBody + 'static>,
) -> Result<actix_web::dev::ServiceResponse<actix_web::body::BoxBody>, actix_web::Error> {
    let maybe_claims = req.extensions().get::<Claims>().cloned();
    let claims = match maybe_claims {
        Some(c) => c,
        None => {
            error!("[AUTH] chat guard ran without Claims — is bearer_auth_middleware registered after it?");
            let resp = error_response(
                StatusCode::UNAUTHORIZED,
                "Authentication required",
                "UNAUTHORIZED",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    let pool = match req.app_data::<web::Data<sqlx::PgPool>>().cloned() {
        Some(pool) => pool,
        None => {
            error!(
                user_id = claims.user_id,
                "[AUTH] missing PgPool app_data for chat guard"
            );
            let resp = error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Server misconfiguration",
                "SERVER_ERROR",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    };

    match chat_access_allowed(pool.get_ref(), &claims).await {
        Ok(true) => {}
        Ok(false) => {
            warn!(user_id = claims.user_id, role = %claims.role, "[AUTH] chat access denied");
            let resp = error_response(
                StatusCode::FORBIDDEN,
                "You are not authorized to use chat",
                "CHAT_ACCESS_DENIED",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
        Err(e) => {
            error!(error = ?e, user_id = claims.user_id, "[AUTH] db error while checking chat access");
            let resp = error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to verify chat access",
                "SERVER_ERROR",
            );
            return Ok(req.into_response(resp).map_into_boxed_body());
        }
    }

    next.call(req).await.map(|res| res.map_into_boxed_body())
}

#[cfg(test)]
mod tests {
    use super::{chat_pair_allowed, chat_party_of, ChatParty};

    #[test]
    fn lawyers_may_chat_with_anyone_but_clients_only_with_lawyers() {
        use ChatParty::{Client, Lawyer};
        assert!(chat_pair_allowed(Lawyer, Lawyer));
        assert!(chat_pair_allowed(Lawyer, Client));
        assert!(chat_pair_allowed(Client, Lawyer));
        assert!(!chat_pair_allowed(Client, Client));
    }

    #[test]
    fn clients_and_approved_lawyers_may_chat() {
        assert_eq!(
            chat_party_of(true, false, "approved", false, false),
            Some(ChatParty::Client)
        );
        assert_eq!(
            chat_party_of(true, true, "approved", false, false),
            Some(ChatParty::Lawyer)
        );
    }

    #[test]
    fn unapproved_lawyers_may_not_chat() {
        for status in ["pending", "rejected"] {
            assert_eq!(
                chat_party_of(true, true, status, false, false),
                None,
                "{status}"
            );
        }
    }

    #[test]
    fn staff_may_not_chat() {
        assert_eq!(chat_party_of(true, false, "approved", true, false), None);
        assert_eq!(chat_party_of(true, false, "approved", false, true), None);
        // A staff account that also applied as a lawyer and is still pending.
        assert_eq!(chat_party_of(true, true, "pending", true, false), None);
    }

    #[test]
    fn approved_lawyer_who_is_also_staff_keeps_lawyer_chat() {
        assert_eq!(
            chat_party_of(true, true, "approved", true, false),
            Some(ChatParty::Lawyer)
        );
    }

    #[test]
    fn deactivated_accounts_may_not_chat() {
        assert_eq!(chat_party_of(false, false, "approved", false, false), None);
        assert_eq!(chat_party_of(false, true, "approved", false, false), None);
    }
}
