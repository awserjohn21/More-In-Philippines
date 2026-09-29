//! Unified Nostr login: one endpoint for every persona.
//!
//! Historically the role a session received was decided by *which* `verify_*` endpoint the
//! client happened to call -- `/api/login/verify_super_admin` minted a super_admin token,
//! `/api/login/verify_lawyer` a lawyer token, and so on. That forced the frontend to ship
//! separate login pages and forced the user to already know which URL served their persona.
//!
//! Here the role is resolved from the `users` row instead, and `POST /api/login/verify_unified`
//! serves everyone. The remaining role-specific endpoints are retained for compatibility.
//!
//! Two deliberate departures from the legacy client/lawyer paths:
//!
//! * **No auto-create.** `get_or_create_user` inserts any unknown npub as an approved client,
//!   which is right for a dedicated client endpoint but wrong for a shared one -- pasting a
//!   random key would silently mint an account. Unknown npubs get `USER_NOT_FOUND` and the
//!   frontend hands off to signup carrying the key the user already holds.
//! * **No `needs_verification`.** That branch only ever fired for a flag-less npub hitting the
//!   lawyer endpoint. `register_user` sets `is_lawyer` at signup, so a real lawyer application
//!   resolves to `lawyer` on its own; a flag-less npub is a client, and the client->lawyer
//!   upgrade path is `POST /api/user_promote`. The branch stays in the `/verify_lawyer` wrapper.

use actix_web::{web, HttpResponse};
use tracing::warn;

use crate::components::authentication::global_auth::{
    build_refresh_cookie, create_jwt, extract_jti, refresh_cookie_name_for_role, verify_challenge,
};
use crate::components::enums::auth::TokenType;
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::ensure_account_active;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::badge_issuance::{
    attempt_account_badge, attempt_account_badge_if_absent, has_active_badge,
};
use crate::components::structs::auth::{ChallengeStore, LoginUserRow, VerifyLoginRequest};

use actix_web::cookie::Cookie;
use chrono::{Duration as ChronoDuration, Utc};

/// What the login gate decided. Handlers turn this into their own JSON shape -- the unified
/// endpoint into the shape below, the legacy wrappers into their existing ones.
pub enum LoginStatus {
    Ok,
    /// Staff awaiting approval. Deliberately carries no token.
    PendingApproval,
    /// Lawyer only. Rejected staff get a 403 instead; a rejected lawyer needs a session to
    /// reach `/profile` and resubmit.
    Rejected,
}

pub struct SessionGrant {
    pub role: &'static str,
    pub status: LoginStatus,
    /// `None` only for a staff `PendingApproval`.
    pub access_token: Option<String>,
    pub refresh_cookie: Option<Cookie<'static>>,
    pub approval_status: String,
    pub rejection_feedback: Option<String>,
}

/// Resolves the session role from the persona flags.
///
/// The platform has one role per account, but the schema permits several (the flags are
/// independent booleans, `redeem_invite` ORs them on, `promote_user` sets `is_lawyer` on an
/// existing row). This is written as a total function with fixed precedence so that state is
/// deterministic rather than undefined -- not because multi-role is a supported feature.
pub fn resolve_role(user: &LoginUserRow) -> &'static str {
    if user.is_super_admin {
        "super_admin"
    } else if user.is_paralegal {
        "paralegal"
    } else if user.is_lawyer {
        "lawyer"
    } else {
        "client"
    }
}

/// True when the row carries more than one persona flag. Should never happen; worth a warning
/// if it does, because `approval_status` is a single column shared by every persona and
/// `promote_user` sets it to `'pending'` -- so a staff account that also applied to be a lawyer
/// would lock itself out of staff login.
fn has_multiple_personas(user: &LoginUserRow) -> bool {
    let flags = [user.is_super_admin, user.is_paralegal, user.is_lawyer];
    flags.iter().filter(|f| **f).count() > 1
}

/// True when the account holds `role`. Keeps the legacy wrappers honest against
/// `resolve_role`'s precedence winner.
fn holds_role(user: &LoginUserRow, role: &str) -> bool {
    match role {
        "super_admin" => user.is_super_admin,
        "paralegal" => user.is_paralegal,
        "lawyer" => user.is_lawyer,
        "client" => true,
        _ => false,
    }
}

pub async fn fetch_login_user(
    pool: &sqlx::PgPool,
    npub: &str,
) -> Result<Option<LoginUserRow>, ApiError> {
    let user = sqlx::query_as!(
        LoginUserRow,
        "SELECT id, npub, is_lawyer, is_super_admin, is_paralegal, approval_status,
                rejection_feedback
         FROM users WHERE npub = $1",
        npub
    )
    .fetch_optional(pool)
    .await?;

    Ok(user)
}

/// The shared login core. Every login handler -- unified and legacy -- goes through this and
/// nothing else, so the two can't drift.
///
/// The per-role gate below is exactly today's behaviour, divergences and all:
///
/// | role        | flag missing         | pending                  | rejected  |
/// |-------------|----------------------|--------------------------|-----------|
/// | super_admin | 403 NOT_SUPER_ADMIN  | ignored -> ok            | ignored -> ok |
/// | paralegal   | 403 NOT_PARALEGAL    | 200 pending, no token    | 403 REJECTED |
/// | lawyer      | 403 (unified) *      | 200 pending + token      | 200 rejected + token |
/// | client      | n/a                  | n/a                      | n/a       |
///
/// \* the legacy `/verify_lawyer` wrapper handles its `needs_verification` case before calling
/// this; see the module docs.
///
/// Super Admin genuinely never gates on `approval_status` -- it only echoes it. The lawyer path
/// deliberately issues a token *before* branching so pending and rejected lawyers can pass
/// `ProtectedRoute`, reach `/profile`, and resubmit; the sensitive endpoints are guarded by
/// `require_approved_lawyer_role`'s live DB check, not by the token's existence.
pub async fn gate_and_issue_session(
    pool: &sqlx::PgPool,
    user: &LoginUserRow,
    role: &'static str,
) -> Result<SessionGrant, ApiError> {
    if has_multiple_personas(user) {
        warn!(
            npub = %user.npub,
            user_id = user.id,
            resolved_role = role,
            "[AUTH] account carries multiple persona flags; role resolution fell back to \
             precedence and the shared approval_status column may gate it unexpectedly"
        );
    }

    // 1. Role-flag check.
    if !holds_role(user, role) {
        let (code, message) = match role {
            "super_admin" => ("NOT_SUPER_ADMIN", "Not a super admin"),
            "paralegal" => ("NOT_PARALEGAL", "Not a paralegal"),
            _ => ("NOT_AUTHORIZED", "Account does not hold this role"),
        };
        log_login_failure(pool, user, role, message).await;
        return Err(ApiError::role_not_held(code, message));
    }

    // 2. A deactivated account keeps its row and its history but must not receive tokens.
    ensure_account_active(pool, user.id).await?;

    // 3. Approval gate. Only staff are blocked here; see the table above.
    let status = match role {
        "paralegal" => match user.approval_status.as_str() {
            "pending" => {
                return Ok(SessionGrant {
                    role,
                    status: LoginStatus::PendingApproval,
                    access_token: None,
                    refresh_cookie: None,
                    approval_status: user.approval_status.clone(),
                    rejection_feedback: user.rejection_feedback.clone(),
                });
            }
            "rejected" => {
                log_login_failure(pool, user, role, "Account rejected").await;
                return Err(ApiError::role_not_held("REJECTED", "Account rejected"));
            }
            _ => LoginStatus::Ok,
        },
        "lawyer" => match user.approval_status.as_str() {
            "pending" => LoginStatus::PendingApproval,
            "rejected" => LoginStatus::Rejected,
            _ => LoginStatus::Ok,
        },
        // super_admin and client are never gated on approval_status.
        _ => LoginStatus::Ok,
    };

    // 4. Badge backfill for accounts the issuance hooks missed. Best-effort throughout -- every
    //    call below swallows its own errors, so login can never fail on account of a badge.
    match role {
        "super_admin" | "paralegal" => {
            attempt_account_badge_if_absent(pool, &user.npub, role).await;
        }
        // Lawyers are normally badged in `approve_lawyer`, but that leaves two ways to end up
        // permanently unbadged: approvals that predate the hook, and the hook's own issuance
        // failing -- it is best-effort, so a failure is silent. Neither is recoverable, because
        // `approve_lawyer` refuses to re-approve an already-approved lawyer. The visible symptom
        // is that the badge gates pro bono (sub-issue #295), so those lawyers' clients are shown
        // no "Request pro bono" button at all.
        //
        // `attempt_account_badge` covers both halves on its own: it inserts the platform badge
        // row with `nostr_delivery_status = 'pending'`, and `services::nostr_badge_outbox` is
        // the only thing that publishes to Nostr now (see its module doc) -- it picks this row
        // up on its next poll. The kind-30777 event is parameterized-replaceable, so that
        // republish supersedes rather than duplicates. Guarded on `has_active_badge` so this
        // costs one indexed lookup per login and a new badge row is queued at most once.
        "lawyer" if user.approval_status == "approved" => {
            // On a lookup error, assume a badge exists: skipping a backfill is cheap, while
            // re-issuing on every login would queue a fresh publish each time.
            if !has_active_badge(pool, &user.npub).await.unwrap_or(true) {
                attempt_account_badge(pool, &user.npub, "lawyer").await;
            }
        }
        // End-users get no badge (migration 020), and an unapproved lawyer is not yet vouched for.
        _ => {}
    }

    // 5. Tokens.
    let access_token = create_jwt(
        user.npub.clone(),
        user.id,
        role.to_string(),
        TokenType::Access,
        user.approval_status.clone(),
    )
    .map_err(|_| ApiError::TokenCreation("Failed to create access token".into()))?;

    let refresh_token = create_jwt(
        user.npub.clone(),
        user.id,
        role.to_string(),
        TokenType::Refresh,
        user.approval_status.clone(),
    )
    .map_err(|_| ApiError::TokenCreation("Failed to create refresh token".into()))?;

    // 6. Persist the refresh JTI.
    let jti = extract_jti(&refresh_token)
        .await
        .ok_or_else(|| ApiError::TokenCreation("Failed to extract JTI".into()))?;

    sqlx::query!(
        "
        INSERT INTO refresh_tokens (user_id, token_hash, created_at, expires_at)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (user_id)
        DO UPDATE SET
            token_hash = EXCLUDED.token_hash,
            created_at = EXCLUDED.created_at,
            expires_at = EXCLUDED.expires_at
        ",
        user.id as i64,
        jti,
        Utc::now(),
        Utc::now() + ChronoDuration::days(30)
    )
    .execute(pool)
    .await?;

    // 7. Cookie.
    let refresh_cookie = build_refresh_cookie(refresh_token, refresh_cookie_name_for_role(role));

    // 8. Room activation. A failure here must not turn an otherwise valid login into a 500 --
    //    log and continue, matching how the lawyer path already treats it.
    if matches!(role, "client") || (role == "lawyer" && matches!(status, LoginStatus::Ok)) {
        if let Err(e) = sqlx::query!("UPDATE rooms SET active = TRUE WHERE room_id = $1", user.id)
            .execute(pool)
            .await
        {
            tracing::error!(error = ?e, user_id = user.id, "failed to activate room during login");
        }
    }

    // 9. Audit. No login path recorded success before this.
    log_event(
        pool,
        LogEventParams {
            category: "auth",
            event_type: "auth.login_succeeded",
            severity: "info",
            actor_user_id: Some(user.id),
            actor_npub: Some(&user.npub),
            actor_role: Some(role),
            message: "Login successful",
            details: None,
        },
    )
    .await;

    Ok(SessionGrant {
        role,
        status,
        access_token: Some(access_token),
        refresh_cookie: Some(refresh_cookie),
        approval_status: user.approval_status.clone(),
        rejection_feedback: user.rejection_feedback.clone(),
    })
}

async fn log_login_failure(pool: &sqlx::PgPool, user: &LoginUserRow, role: &str, message: &str) {
    log_event(
        pool,
        LogEventParams {
            category: "auth",
            event_type: "auth.login_failed",
            severity: "warning",
            actor_user_id: Some(user.id),
            actor_npub: Some(&user.npub),
            actor_role: Some(role),
            message,
            details: None,
        },
    )
    .await;
}

/// POST /api/login/verify_unified — the one login endpoint.
///
/// Response keys are always present, `null` where inapplicable, so the frontend branches on
/// `(status, role)` and never has to feature-detect a missing field across the legacy shapes.
pub async fn verify_unified_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &form).await?;

    let user = fetch_login_user(pool.get_ref(), &form.npub)
        .await?
        .ok_or_else(|| ApiError::user_not_found("This key isn't registered on MIL - Online"))?;

    let role = resolve_role(&user);
    let grant = gate_and_issue_session(pool.get_ref(), &user, role).await?;

    let status = match grant.status {
        LoginStatus::Ok => "ok",
        LoginStatus::PendingApproval => "pending_approval",
        LoginStatus::Rejected => "rejected",
    };

    let message = match (status, grant.role) {
        ("pending_approval", "lawyer") => "Your account is pending Super Admin approval",
        ("pending_approval", _) => "Your account is pending approval.",
        ("rejected", _) => "Your application was rejected",
        _ => "Login successful",
    };

    let body = serde_json::json!({
        "status": status,
        "role": grant.role,
        "message": message,
        "npub": user.npub,
        "token": grant.access_token,
        "approval_status": grant.approval_status,
        "rejection_feedback": grant.rejection_feedback,
    });

    let mut response = HttpResponse::Ok();
    if let Some(cookie) = grant.refresh_cookie {
        // `; Partitioned` by hand: build_refresh_cookie says why.
        response.insert_header(("Set-Cookie", format!("{cookie}; Partitioned")));
    }

    Ok(response.json(body))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(is_super_admin: bool, is_paralegal: bool, is_lawyer: bool) -> LoginUserRow {
        LoginUserRow {
            id: 1,
            npub: "npub1test".into(),
            is_lawyer,
            is_super_admin,
            is_paralegal,
            approval_status: "approved".into(),
            rejection_feedback: None,
        }
    }

    #[test]
    fn resolves_each_persona_from_its_own_flag() {
        assert_eq!(resolve_role(&row(true, false, false)), "super_admin");
        assert_eq!(resolve_role(&row(false, true, false)), "paralegal");
        assert_eq!(resolve_role(&row(false, false, true)), "lawyer");
    }

    #[test]
    fn no_flags_resolves_to_client() {
        assert_eq!(resolve_role(&row(false, false, false)), "client");
    }

    #[test]
    fn multiple_flags_resolve_by_precedence() {
        // Shouldn't occur in practice, but must be deterministic if it ever does.
        assert_eq!(resolve_role(&row(true, false, true)), "super_admin");
        assert_eq!(resolve_role(&row(false, true, true)), "paralegal");
    }

    #[test]
    fn detects_multi_persona_rows() {
        assert!(!has_multiple_personas(&row(false, true, false)));
        assert!(!has_multiple_personas(&row(false, false, false)));
        assert!(has_multiple_personas(&row(true, false, true)));
    }

    #[test]
    fn holds_role_matches_the_flag_not_the_precedence_winner() {
        // A super admin who is also a lawyer resolves to super_admin, but the legacy
        // /verify_lawyer wrapper must still accept them as a lawyer.
        let u = row(true, false, true);
        assert!(holds_role(&u, "lawyer"));
        assert!(holds_role(&u, "super_admin"));
        assert!(!holds_role(&u, "paralegal"));
        // Every account can hold a client session.
        assert!(holds_role(&row(false, false, false), "client"));
    }
}
