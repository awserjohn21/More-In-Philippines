use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::errors::ApiError;
use crate::components::services::badge_issuance::has_active_badge;
use crate::components::services::badge_issuance::render_badge_data_url;
use crate::components::services::badge_request::{
    latest_request_status, log_requested, RequestStatus,
};

/// GET /api/account/badge
///
/// Returns the authenticated caller's OWN active platform badge, scoped strictly
/// to `claims.sub` (their npub). There is no request parameter naming whose badge
/// to fetch, so there is no IDOR surface (Security Plan §2.3 / ASVS V4). Works for
/// every authenticated role. Gated by `bearer_auth_middleware`.
/// Returns 404 (`NOT_FOUND`) if no active badge has been issued yet — the frontend
/// treats this as the expected "badge pending" state, not an error.
pub async fn get_account_badge(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    match sqlx::query!(
        "SELECT badge_image, badge_type, issued_at, badge_version,
                nip58_award_event_id, nip58_badge_coordinate
         FROM account_badges
         WHERE npub = $1 AND revoked_at IS NULL",
        claims.sub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            // Drawn from current data; the stored copy is only the issuance record.
            "badge_image":   render_badge_data_url(pool.get_ref(), &claims.sub, &row.badge_type, row.issued_at)
                .await
                .unwrap_or(row.badge_image),
            "badge_type":    row.badge_type,
            "issued_at":     row.issued_at,
            "badge_version": row.badge_version,
            // NIP-58 dual-publish (additive, kind 30777 stays authoritative — see
            // nostr_badge.rs's module doc). Null whenever NIP-58 publishing was
            // skipped (env unset) or hasn't happened yet; the frontend must treat
            // null as "cannot offer Accept yet," not an error.
            "nip58_award_event_id":   row.nip58_award_event_id,
            "nip58_badge_coordinate": row.nip58_badge_coordinate,
        }))),
        Ok(None) => Err(ApiError::NotFound("Badge not yet issued".into())),
        Err(e) => {
            error!(error = ?e, npub = %claims.sub, "DB error fetching account badge");
            Err(ApiError::Db(e))
        }
    }
}

/// Most versions the badge history returns: a badge is reissued rarely, so this is all of them.
const BADGE_HISTORY_LIMIT: i64 = 20;

/// Issue and reissue events for one npub, newest first. `badge_issuance` logs every version
/// with the npub and version in `details`.
const BADGE_HISTORY_SQL: &str =
    "SELECT (details ->> 'badge_version')::int AS version, occurred_at AS issued_at
     FROM audit_logs
     WHERE category = 'badge'
       AND event_type IN ('badge.issued', 'badge.reissued')
       AND details ->> 'npub' = $1
     ORDER BY occurred_at DESC
     LIMIT $2";

#[derive(sqlx::FromRow)]
struct BadgeHistoryRow {
    version: Option<i32>,
    issued_at: chrono::DateTime<chrono::Utc>,
}

/// GET /api/account/badge/history — when the caller's own badge was issued and reissued,
/// newest first, for "Earlier versions" on My Badge. Self-scoped to `claims.sub` exactly like
/// `/account/badge`: no parameter names whose history to read.
pub async fn get_account_badge_history(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    let rows = sqlx::query_as::<_, BadgeHistoryRow>(BADGE_HISTORY_SQL)
        .bind(&claims.sub)
        .bind(BADGE_HISTORY_LIMIT)
        .fetch_all(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, npub = %claims.sub, "DB error fetching badge history");
            ApiError::Db(e)
        })?;

    let items: Vec<_> = rows
        .into_iter()
        .map(|r| {
            serde_json::json!({
                "version": r.version,
                "issued_at": r.issued_at,
                "npub": claims.sub,
            })
        })
        .collect();
    Ok(HttpResponse::Ok().json(serde_json::json!({ "items": items })))
}

/// GET /api/lawyers/badge
///
/// Thin alias kept for the shipped lawyer UI during the transition to
/// `account_badges`. Reads the caller's active badge from the generalized table
/// (a lawyer's active badge is their `lawyer` badge). Route is gated by
/// `require_approved_lawyer_role` + `bearer_auth_middleware`.
/// Returns 404 if the badge has not been issued yet (approval pending or gen failed).
pub async fn get_lawyer_badge(req: HttpRequest, pool: web::Data<PgPool>) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

    match sqlx::query!(
        "SELECT badge_image, issued_at, badge_version
         FROM account_badges
         WHERE npub = $1 AND revoked_at IS NULL",
        claims.sub
    )
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(row)) => Ok(HttpResponse::Ok().json(serde_json::json!({
            "badge_image":   render_badge_data_url(pool.get_ref(), &claims.sub, "lawyer", row.issued_at)
                .await
                .unwrap_or(row.badge_image),
            "issued_at":     row.issued_at,
            "badge_version": row.badge_version,
        }))),
        Ok(None) => Err(ApiError::NotFound("Badge not yet issued".into())),
        Err(e) => {
            error!(error = ?e, npub = %claims.sub, "DB error fetching badge");
            Err(ApiError::Db(e))
        }
    }
}

/// GET /api/lawyers/badge_request
///
/// Self-scoped status check for the legacy-lawyer badge request flow (see
/// `services::badge_request` for the full design). Gated by
/// `require_approved_lawyer_role` + `bearer_auth_middleware`. Lets the Profile →
/// Badge tab decide whether to show "Request Badge", a pending notice, or a
/// rejection reason with a "Request Again" action.
pub async fn get_badge_request_status(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    let badged = has_active_badge(pool.get_ref(), &claims.sub)
        .await
        .map_err(|e| {
            error!(error = ?e, npub = %claims.sub, "DB error checking active badge");
            ApiError::Db(e)
        })?;

    if badged {
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "status": "active",
            "feedback": Option::<String>::None,
        })));
    }

    let status = latest_request_status(pool.get_ref(), &claims.sub)
        .await
        .map_err(|e| {
            error!(error = ?e, npub = %claims.sub, "DB error checking badge request status");
            ApiError::Db(e)
        })?;

    let feedback = match &status {
        RequestStatus::Rejected { feedback } => feedback.clone(),
        _ => None,
    };

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": status.as_str(),
        "feedback": feedback,
    })))
}

/// POST /api/lawyers/badge_request
///
/// Self-service badge request for an approved lawyer with no active badge yet
/// (typically one approved before badge issuance existed). Re-checks eligibility
/// server-side — the frontend button is expected to hide itself once already
/// pending/badged, but that's UI convenience only, never trusted here.
pub async fn create_badge_request(
    req: HttpRequest,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    let badged = has_active_badge(pool.get_ref(), &claims.sub)
        .await
        .map_err(|e| {
            error!(error = ?e, npub = %claims.sub, "DB error checking active badge");
            ApiError::Db(e)
        })?;

    if badged {
        return Err(ApiError::ConflictWithCode(
            "You already have an active badge.".into(),
            "ALREADY_BADGED",
        ));
    }

    let status = latest_request_status(pool.get_ref(), &claims.sub)
        .await
        .map_err(|e| {
            error!(error = ?e, npub = %claims.sub, "DB error checking badge request status");
            ApiError::Db(e)
        })?;

    if status == RequestStatus::Pending {
        return Err(ApiError::ConflictWithCode(
            "Your badge request is already pending review.".into(),
            "REQUEST_ALREADY_PENDING",
        ));
    }

    log_requested(pool.get_ref(), claims.user_id, &claims.sub).await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "pending" })))
}

#[cfg(test)]
mod history_tests {
    use super::*;

    // Self-scoped: the only npub in the query is the caller's own, bound as $1.
    #[test]
    fn history_reads_only_the_callers_own_issue_events() {
        assert!(BADGE_HISTORY_SQL.contains("details ->> 'npub' = $1"));
        assert!(BADGE_HISTORY_SQL.contains("category = 'badge'"));
        assert!(BADGE_HISTORY_SQL.contains("event_type IN ('badge.issued', 'badge.reissued')"));
    }

    #[test]
    fn history_is_newest_first_and_capped() {
        assert!(BADGE_HISTORY_SQL.contains("ORDER BY occurred_at DESC"));
        assert!(BADGE_HISTORY_SQL.contains("LIMIT $2"));
        assert_eq!(BADGE_HISTORY_LIMIT, 20);
    }
}
