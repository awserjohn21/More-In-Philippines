use actix_web::web;
use actix_web::HttpResponse;

use crate::components::authentication::global_auth::{
    add_native_refresh_token, get_or_create_user, set_refresh_cookie, verify_challenge,
};
use crate::components::authentication::unified_auth::{fetch_login_user, gate_and_issue_session};
use crate::components::errors::ApiError;
use crate::components::structs::auth::{ChallengeStore, VerifyLoginRequest};

/// Verifies a client login request.
///
/// Thin wrapper over the shared login core (`unified_auth::gate_and_issue_session`); kept for
/// compatibility rather than routing every client through `/verify_unified`. Response shape is
/// byte-identical to the pre-refactor handler. `get_or_create_user` is kept here deliberately —
/// auto-creating an unknown npub as a client is correct for this dedicated endpoint, unlike the
/// unified one, which never auto-creates.
pub async fn verify_login(
    pool: web::Data<sqlx::PgPool>,
    store: web::Data<ChallengeStore>,
    form: web::Json<VerifyLoginRequest>,
) -> Result<HttpResponse, ApiError> {
    println!("Verifying challenge for npub: {}", form.npub);

    verify_challenge(&store, &form).await?;
    get_or_create_user(&pool, &form.npub).await?;

    // Re-fetch as a `LoginUserRow` — `get_or_create_user` returns the narrower `UserInfo`,
    // which lacks the persona flags `gate_and_issue_session` needs. The row is guaranteed to
    // exist: it was just inserted or found above.
    let user = fetch_login_user(pool.get_ref(), &form.npub)
        .await?
        .ok_or_else(|| ApiError::Internal("user row vanished immediately after upsert".into()))?;

    let grant = gate_and_issue_session(pool.get_ref(), &user, "client").await?;

    let mut body = serde_json::json!({
        "message": "Login Successful",
        "npub": user.npub,
        "token": grant.access_token
    });
    add_native_refresh_token(&mut body, form.client, grant.refresh_cookie.as_ref());

    let mut response = HttpResponse::Ok();
    if let Some(cookie) = grant.refresh_cookie {
        set_refresh_cookie(&mut response, &cookie);
    }

    Ok(response.json(body))
}
