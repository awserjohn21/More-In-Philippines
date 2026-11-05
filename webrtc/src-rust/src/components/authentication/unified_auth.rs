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
//! * **No silent auto-create.** `get_or_create_user` inserts any unknown npub as an approved
//!   client, which is right for a dedicated client endpoint but wrong for a shared one -- pasting
//!   a mistyped key would silently mint an account. Unknown npubs get `USER_NOT_FOUND`; the
//!   login page then names the key and the user either registers it as a client (a second
//!   request with `register_if_new`) or goes to signup. Only that explicit second request creates
//!   an account, so a key from another Nostr app can join without a separate signup.
//! * **No `needs_verification`.** That branch only ever fired for a flag-less npub hitting the
//!   lawyer endpoint. `register_user` sets `role = 'lawyer'` at signup, so a real lawyer application
//!   resolves to `lawyer` on its own; an unrecognised npub is a client, and the client->lawyer
//!   upgrade path is `POST /api/user_promote`. The branch stays in the `/verify_lawyer` wrapper.

use actix_web::{web, HttpResponse};
use nostr::prelude::*;

use crate::components::authentication::global_auth::{
    add_native_refresh_token, build_refresh_cookie, create_jwt, extract_jti, get_or_create_user,
    refresh_cookie_name_for_role, set_refresh_cookie, store_refresh_session, verify_challenge,
};
use crate::components::enums::auth::TokenType;
use crate::components::errors::ApiError;
use crate::components::services::account_lifecycle::ensure_account_active;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::badge_issuance::{
    attempt_account_badge, attempt_account_badge_if_absent, has_active_badge,
};
use crate::components::structs::auth::{ChallengeStore, LoginUserRow, VerifyLoginRequest};
use crate::components::structs::roles::{is_host_role, HOST_ROLE};

use actix_web::cookie::Cookie;

/// What the login gate decided. Handlers turn this into their own JSON shape -- the unified
/// endpoint into the shape below, the legacy wrappers into their existing ones.
pub enum LoginStatus {
    Ok,
    /// Lawyer awaiting approval. Still carries a token: a pending lawyer needs a session to reach
    /// `/profile` and see their status. (Paralegals used to be gated here too, with no token; they
    /// have no approval state now -- see `gate_and_issue_session`.)
    PendingApproval,
    /// Lawyer only: a rejected lawyer needs a session to reach `/profile` and resubmit.
    Rejected,
}

pub struct SessionGrant {
    pub role: &'static str,
    pub status: LoginStatus,
    /// Always `Some` today. It stays an `Option` because the response and the legacy wrappers are
    /// written against that shape, and a future gate may withhold a token again.
    pub access_token: Option<String>,
    pub refresh_cookie: Option<Cookie<'static>>,
    pub approval_status: String,
    pub rejection_feedback: Option<String>,
}

/// Resolves the session role from `users.role`.
///
/// The column is a single value, so there is nothing to resolve -- this only normalises an
/// unrecognised value (the CHECK constraint should make that impossible) to the least-privileged
/// role rather than letting it through as a string the guards have never seen. It used to apply a
/// fixed precedence over three independent booleans (`super_admin > paralegal > lawyer`); that
/// precedence now lives in migration 077's backfill and the transition-window trigger.
pub fn resolve_role(user: &LoginUserRow) -> &'static str {
    match user.role.as_str() {
        "host" => HOST_ROLE,
        "paralegal" => "paralegal",
        "lawyer" => "lawyer",
        // Includes `tech`: the vocabulary accepts it, but it is granted nothing, so an account that
        // holds it gets the least-privileged session until someone defines what it is for.
        _ => "client",
    }
}

/// True when the account holds `role`. Keeps the legacy per-role wrappers honest: each demands
/// the role its own endpoint is named for. A client session is open to every account.
fn holds_role(user: &LoginUserRow, role: &str) -> bool {
    match role {
        "client" => true,
        other => user.role == other,
    }
}

/// The `(code, message)` for a login attempt as a role the account does not hold. Keyed by
/// [`is_host_role`] rather than a literal.
fn role_not_held_error(role: &str) -> (&'static str, &'static str) {
    if is_host_role(role) {
        ("NOT_SUPER_ADMIN", "Not a super admin")
    } else if role == "paralegal" {
        ("NOT_PARALEGAL", "Not a paralegal")
    } else {
        ("NOT_AUTHORIZED", "Account does not hold this role")
    }
}

/// Whether a successful login as `role` lazily backfills the account's platform badge (staff only;
/// lawyers are badged at approval, and clients get none).
fn backfills_staff_badge(role: &str) -> bool {
    is_host_role(role) || role == "paralegal"
}

pub async fn fetch_login_user(
    pool: &sqlx::PgPool,
    npub: &str,
) -> Result<Option<LoginUserRow>, ApiError> {
    let user = sqlx::query_as!(
        LoginUserRow,
        "SELECT u.id, u.npub, u.role, aa.approval_status AS \"approval_status!\", aa.rejection_feedback
         FROM users u JOIN account_approval aa ON aa.user_id = u.id WHERE u.npub = $1",
        npub
    )
    .fetch_optional(pool)
    .await?;

    Ok(user)
}

/// The shared login core. Every login handler -- unified and legacy -- goes through this and
/// nothing else, so the two can't drift.
///
/// The per-role gate below:
///
/// | role        | role not held        | pending                  | rejected  |
/// |-------------|----------------------|--------------------------|-----------|
/// | super_admin | 403 NOT_SUPER_ADMIN  | n/a (no approval state)  | n/a       |
/// | paralegal   | 403 NOT_PARALEGAL    | n/a (no approval state)  | n/a       |
/// | lawyer      | 403 (unified) *      | 200 pending + token      | 200 rejected + token |
/// | client      | n/a                  | n/a                      | n/a       |
///
/// Only lawyers have an approval workflow (`lawyer_approval_requests`); the `approval_status` the
/// other roles carry is the view `account_approval`'s constant 'approved'. A paralegal used to be
/// gated on 'pending' (200, no token) and 'rejected' (403 REJECTED), but nothing could ever write
/// either state to a paralegal: invites create them 'approved' and the only writers of 'pending' are
/// lawyer-only. Those arms were reachable solely through the multi-persona state that `users.role`
/// made unrepresentable, where a paralegal who also applied as a lawyer locked themselves out of
/// staff login. They are deleted, not left as dead code.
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
    // 1. Role check.
    if !holds_role(user, role) {
        let (code, message) = role_not_held_error(role);
        log_login_failure(pool, user, role, message).await;
        return Err(ApiError::role_not_held(code, message));
    }

    // 2. A deactivated account keeps its row and its history but must not receive tokens.
    ensure_account_active(pool, user.id).await?;

    // A key reported lost may be in someone else's hands: no session of any role. A merely
    // revoked lawyer is refused only a lawyer session until a new verification is approved.
    let verification: Option<String> = sqlx::query_scalar(
        "SELECT verification_status FROM lawyer_approval_requests WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_optional(pool)
    .await?;
    if verification.as_deref() == Some("compromised") {
        let err = crate::components::services::lost_key::compromised_error(pool, user.id).await;
        log_login_failure(pool, user, role, "Key reported lost").await;
        return Err(err);
    }
    if role == "lawyer" && verification.as_deref() == Some("revoked") {
        let err = ApiError::verification_revoked();
        log_login_failure(pool, user, role, "Lawyer verification revoked").await;
        return Err(err);
    }

    // 3. Approval gate. Only lawyers have an approval state; see the table above.
    let status = match role {
        "lawyer" => match user.approval_status.as_str() {
            "pending" => LoginStatus::PendingApproval,
            "rejected" => LoginStatus::Rejected,
            _ => LoginStatus::Ok,
        },
        // super_admin, paralegal and client have no approval state to gate on.
        _ => LoginStatus::Ok,
    };

    // 4. Badge backfill for accounts the issuance hooks missed. Best-effort throughout -- every
    //    call below swallows its own errors, so login can never fail on account of a badge.
    match role {
        r if backfills_staff_badge(r) => {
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
            renew_lawyer_verification(pool, user.id, &user.npub).await;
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

    store_refresh_session(pool, user.id, &jti).await?;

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

/// Signed-challenge login renews the lawyer's verification window and, if the badge was last
/// published over 24h ago, re-arms the outbox so the kind-30777 expiration tag moves forward.
/// Best-effort: never fails the login. Token refresh does not come through here.
async fn renew_lawyer_verification(pool: &sqlx::PgPool, user_id: i32, npub: &str) {
    if let Err(e) = sqlx::query(
        "UPDATE lawyer_approval_requests SET last_renewed_at = now()
         WHERE user_id = $1 AND approval_status = 'approved' AND verification_status = 'active'",
    )
    .bind(user_id)
    .execute(pool)
    .await
    {
        tracing::error!(error = ?e, user_id, "failed to renew lawyer verification");
        return;
    }
    // Delivered rows only; nostr_last_attempt_at is set when the outbox claims the row.
    if let Err(e) = sqlx::query(
        "UPDATE account_badges SET nostr_delivery_status = 'pending',
                nostr_delivery_attempts = 0, nostr_next_attempt_at = now()
         WHERE npub = $1 AND badge_type = 'lawyer' AND revoked_at IS NULL
           AND nostr_delivery_status = 'delivered'
           AND (nostr_last_attempt_at IS NULL OR nostr_last_attempt_at < now() - interval '24 hours')",
    )
    .bind(npub)
    .execute(pool)
    .await
    {
        tracing::error!(error = ?e, user_id, "failed to re-arm badge publish after renewal");
    }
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
/// The lowercase bech32 npub for a key written as hex, uppercase or `nostr:` text. `verify_challenge`
/// accepts all of those, but `users.npub` is matched by string, so registering the raw text would
/// give one key a second account next to its canonical npub.
fn canonical_npub(raw: &str) -> String {
    PublicKey::parse(raw)
        .ok()
        .and_then(|key| key.to_bech32().ok())
        .unwrap_or_else(|| raw.to_string())
}

pub async fn verify_unified_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    verify_challenge(&store, &form).await?;

    let npub = canonical_npub(&form.npub);
    let mut found = fetch_login_user(pool.get_ref(), &npub).await?;
    if found.is_none() && form.register_if_new {
        // Also refuses a retired key, so a key that moved to a new account cannot start over here.
        get_or_create_user(pool.get_ref(), &npub).await?;
        found = fetch_login_user(pool.get_ref(), &npub).await?;
    }

    let Some(user) = found else {
        // A key that moved to a new account has no row any more but must stay refused.
        crate::components::services::lost_key::ensure_key_not_retired(pool.get_ref(), &npub, true)
            .await?;
        return Err(ApiError::user_not_found(
            "This key isn't registered on MoreInLaw",
        ));
    };

    let role = resolve_role(&user);
    // A revoked lawyer still gets a client session on the web; the 403 stays for lawyer-only
    // callers (`verify_lawyer_login`).
    // A compromised key gets no fallback: KEY_COMPROMISED is returned as is.
    let mut verification_revoked = false;
    let grant = match gate_and_issue_session(pool.get_ref(), &user, role).await {
        Err(ApiError::Coded {
            code: "VERIFICATION_REVOKED",
            ..
        }) if role == "lawyer" => {
            verification_revoked = true;
            gate_and_issue_session(pool.get_ref(), &user, "client").await?
        }
        other => other?,
    };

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

    let mut body = serde_json::json!({
        "status": status,
        "role": grant.role,
        "message": message,
        "npub": user.npub,
        "token": grant.access_token,
        "approval_status": grant.approval_status,
        "rejection_feedback": grant.rejection_feedback,
        "verification_revoked": verification_revoked,
    });
    add_native_refresh_token(&mut body, form.client, grant.refresh_cookie.as_ref());

    let mut response = HttpResponse::Ok();
    if let Some(cookie) = grant.refresh_cookie {
        set_refresh_cookie(&mut response, &cookie);
    }

    Ok(response.json(body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_npub_folds_hex_and_uppercase_to_the_lowercase_npub() {
        let keys = nostr::Keys::generate();
        let npub = keys.public_key().to_bech32().unwrap();
        assert_eq!(canonical_npub(&keys.public_key().to_hex()), npub);
        assert_eq!(canonical_npub(&npub.to_uppercase()), npub);
        assert_eq!(canonical_npub(&npub), npub);
    }

    #[test]
    fn canonical_npub_leaves_an_unparseable_value_alone() {
        assert_eq!(canonical_npub("not a key"), "not a key");
    }

    fn row(role: &str) -> LoginUserRow {
        LoginUserRow {
            id: 1,
            npub: "npub1test".into(),
            role: role.into(),
            approval_status: "approved".into(),
            rejection_feedback: None,
        }
    }

    #[test]
    fn resolves_each_role_from_the_column() {
        assert_eq!(resolve_role(&row("host")), HOST_ROLE);
        assert_eq!(resolve_role(&row("paralegal")), "paralegal");
        assert_eq!(resolve_role(&row("lawyer")), "lawyer");
        assert_eq!(resolve_role(&row("client")), "client");
    }

    #[test]
    fn an_unrecognised_role_resolves_to_the_least_privileged() {
        // The CHECK constraint makes this unreachable, but a value the guards have never seen
        // must not be passed through as if it were privileged.
        assert_eq!(resolve_role(&row("admin")), "client");
        assert_eq!(resolve_role(&row("")), "client");
        // `tech` is accepted by the schema but granted nothing.
        assert_eq!(resolve_role(&row("tech")), "client");
    }

    #[test]
    fn the_host_resolves_and_holds_its_role() {
        assert_eq!(resolve_role(&row("host")), HOST_ROLE);
        assert!(holds_role(&row("host"), "host"));
        assert!(!holds_role(&row("paralegal"), "host"));
        assert!(!holds_role(&row("lawyer"), "host"));
    }

    #[test]
    fn the_retired_host_name_resolves_to_the_least_privileged_and_holds_nothing() {
        // The CHECK no longer allows it; if a row somehow held it, it must not be privileged.
        assert_eq!(resolve_role(&row("super_admin")), "client");
        assert!(!holds_role(&row("super_admin"), "host"));
    }

    #[test]
    fn the_host_gets_its_specific_error() {
        assert_eq!(
            role_not_held_error("host"),
            ("NOT_SUPER_ADMIN", "Not a super admin")
        );
        assert_eq!(role_not_held_error("paralegal").0, "NOT_PARALEGAL");
        assert_eq!(role_not_held_error("lawyer").0, "NOT_AUTHORIZED");
        assert_eq!(role_not_held_error("client").0, "NOT_AUTHORIZED");
    }

    #[test]
    fn staff_get_a_badge_backfill() {
        assert!(backfills_staff_badge("host"));
        assert!(!backfills_staff_badge("super_admin"));
        assert!(backfills_staff_badge("paralegal"));
        assert!(!backfills_staff_badge("lawyer"));
        assert!(!backfills_staff_badge("client"));
        assert!(!backfills_staff_badge("tech"));
    }

    #[test]
    fn holds_role_is_exact_for_everything_but_client() {
        // A super admin is no longer also a lawyer: the legacy /verify_lawyer wrapper must
        // refuse them, where the old independent flags let them through.
        let u = row("host");
        assert!(holds_role(&u, "host"));
        assert!(!holds_role(&u, "lawyer"));
        assert!(!holds_role(&u, "paralegal"));
        // Every account can hold a client session.
        assert!(holds_role(&row("client"), "client"));
        assert!(holds_role(&u, "client"));
    }
}
