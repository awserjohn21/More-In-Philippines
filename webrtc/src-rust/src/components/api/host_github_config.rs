//! Host-editable GitHub integration config for operational ticket routing -- the repo a
//! `target_repo = 'host'` ticket gets filed to (see `structs::support_ticket::guess_target_repo`
//! and `services::github_issue_outbox`). Distinct from the maintainer repo, which stays
//! env-var-configured (`HOST_GITHUB_TOKEN`/`HOST_GITHUB_REPO_URL`) since it isn't
//! per-deployment. Super Admin only -- this is a secret (the token) plus a
//! privilege-adjacent setting (where this deployment's operational issues get filed),
//! following the same super-admin-only posture as `accounts`/`tab_permissions`.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::github_issue::parse_repo_slug;
use crate::components::services::host_github_config_cache::HostGithubConfigCache;
use crate::components::services::message_crypto;
use crate::components::structs::host_github_config::{
    HostGithubConfigResponse, UpdateHostGithubConfigRequest,
};

/// GET /api/superadmin/host_github_config — never returns the token, only whether one is set.
pub async fn get_host_github_config(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let row: Option<(Option<String>, Option<Vec<u8>>)> =
        sqlx::query_as("SELECT repo_url, api_token_enc FROM host_github_config WHERE id = 1")
            .fetch_optional(pool.get_ref())
            .await
            .map_err(|e| {
                error!(error = ?e, "[HOST_GITHUB_CONFIG] failed to load config");
                ApiError::Db(e)
            })?;

    let (repo_url, token_enc) = row.unwrap_or((None, None));
    Ok(HttpResponse::Ok().json(HostGithubConfigResponse {
        repo_url,
        configured: token_enc.is_some(),
    }))
}

/// PUT /api/superadmin/host_github_config — Super Admin only. `repo_url`: `Some("")` clears
/// it, `Some(nonempty)` must parse via `parse_repo_slug` (400 otherwise -- this is direct user
/// input, not a `.env` file, so a bad value gets a clear rejection instead of silently
/// producing a worker that can never file). `api_token`: omitted or empty leaves the stored
/// value unchanged (write-only, same convention as `database_admin.rs`'s BTCPay API key --
/// there is deliberately no way to read it back, only to know `configured` is true).
pub async fn update_host_github_config(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    cache: web::Data<HostGithubConfigCache>,
    body: web::Json<UpdateHostGithubConfigRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;

    // Three states repo_url can be in, which a plain COALESCE can't distinguish on its own:
    // omitted (leave the stored value untouched), `""` (explicit clear -> NULL), or a
    // non-empty value (validate + store). `repo_url_provided` + a nullable value, combined
    // with a `CASE` in the UPDATE below, lets "clear" and "unchanged" both be representable
    // even though both would otherwise collapse to a bound NULL.
    let repo_url_provided = body.repo_url.is_some();
    let repo_url: Option<String> = match body.repo_url.as_deref().map(str::trim) {
        None | Some("") => None, // omitted -> ignored below; "" -> explicit clear to NULL
        Some(raw) => {
            let slug = parse_repo_slug(raw).ok_or_else(|| {
                ApiError::BadRequest("repo_url must be a GitHub owner/repo slug or URL".into())
            })?;
            Some(slug)
        }
    };

    let token_enc: Option<Vec<u8>> = match body.api_token.as_deref().map(str::trim) {
        Some(token) if !token.is_empty() => {
            let key = message_crypto::load_key().map_err(|e| {
                error!(error = ?e, "[HOST_GITHUB_CONFIG] CHAT_ENCRYPTION_KEY unavailable");
                ApiError::Internal("Server is misconfigured for storing secrets.".into())
            })?;
            let (ciphertext, nonce) =
                message_crypto::encrypt_message(&key, token).map_err(|e| {
                    error!(error = ?e, "[HOST_GITHUB_CONFIG] failed to encrypt token");
                    ApiError::Internal("Failed to secure the GitHub token.".into())
                })?;
            let mut enc = nonce;
            enc.extend_from_slice(&ciphertext);
            Some(enc)
        }
        _ => None,
    };

    let repo_url_changed = repo_url_provided;
    let token_changed = token_enc.is_some();

    sqlx::query!(
        "UPDATE host_github_config SET
            repo_url = CASE WHEN $1 THEN $2 ELSE repo_url END,
            api_token_enc = COALESCE($3, api_token_enc),
            updated_by_user_id = $4,
            updated_at = NOW()
         WHERE id = 1",
        repo_url_provided,
        repo_url,
        token_enc,
        claims.user_id,
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_GITHUB_CONFIG] failed to update config");
        ApiError::Db(e)
    })?;

    // Synchronous reload so the process that served this PUT picks up the change
    // immediately; other processes converge within `HOST_GITHUB_CONFIG_REFRESH_SECS`.
    if let Err(e) = cache.reload(pool.get_ref()).await {
        error!(error = ?e, "[HOST_GITHUB_CONFIG] failed to refresh cache after update");
    }

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.host_github_config_updated",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Host GitHub integration config updated",
            details: Some(serde_json::json!({
                "repo_url_changed": repo_url_changed,
                "token_changed": token_changed,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}
