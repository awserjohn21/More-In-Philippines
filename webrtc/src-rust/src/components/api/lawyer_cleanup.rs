use actix_web::{web, HttpRequest, HttpResponse};
use serde_json::json;
use crate::components::errors::ApiError;
use crate::components::structs::lawyer_cleanup::{
    BulkDeleteLawyersRequest, InactiveLawyerItem, InactiveLawyerQuery,
};
use crate::components::api::user_deletion::delete_user_cascade;
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::services::audit_log::{log_event, LogEventParams};

const DEFAULT_INACTIVE_DAYS: i64 = 90;

/// Floor on the inactivity window. A destructive bulk tool must not be operable with a
/// near-zero window even by an authenticated Super Admin, and the value arrives from a
/// client-supplied query param (§3.1: never trust the payload to widen a destructive scope).
const MIN_INACTIVE_DAYS: i64 = 30;

fn resolve_inactive_days(requested: Option<i64>) -> i64 {
    let default = std::env::var("INACTIVE_LAWYER_CLEANUP_DAYS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_INACTIVE_DAYS);
    
    requested.unwrap_or(default).max(MIN_INACTIVE_DAYS)
}

pub async fn list_inactive_unapproved_lawyers(
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<InactiveLawyerQuery>,
) -> Result<HttpResponse, ApiError> {
    let days = resolve_inactive_days(query.days);

    let lawyers = sqlx::query_as!(
        InactiveLawyerItem,
        r#"
        SELECT u.id AS user_id, u.npub, u.approval_status, s.full_name,
               u.created_at, u.last_login_at,
               GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at)) AS "last_activity_at!",
               EXTRACT(DAY FROM NOW() - GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at)))::bigint AS inactive_days
          FROM users u
          LEFT JOIN LATERAL (
              SELECT full_name FROM affidavit_screening_submissions
               WHERE lawyer_id = u.id ORDER BY created_at DESC LIMIT 1
          ) s ON true
         WHERE u.is_lawyer = true
           AND u.approval_status IN ('pending', 'rejected')
           AND GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at)) < NOW() - make_interval(days => $1::int)
         ORDER BY GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at)) ASC
        "#,
        days as i32
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(ApiError::Db)?;

    Ok(HttpResponse::Ok().json(lawyers))
}

/// Bulk deletes inactive unapproved lawyers.
/// 
/// **Retry semantics:** This endpoint is idempotent by construction. 
/// A replay of a previously successful payload will find the rows already gone, 
/// the `FOR UPDATE` query will return fewer records than requested, and the batch 
/// will safely abort with a 409 Conflict rather than corrupting data.
pub async fn bulk_delete_inactive_lawyers(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    body: web::Json<BulkDeleteLawyersRequest>,
) -> Result<HttpResponse, ApiError> {
    // 1. Auth check
    let claims = check_auth_bearer(&req)?;
    let days = resolve_inactive_days(body.days);

    // 2. Pre-flight validations
    if body.npubs.is_empty() {
        // Adjust the enum variant if your ApiError looks slightly different
        return Err(ApiError::BadRequest("npubs must not be empty".to_string()));
    }
    if body.npubs.len() > 200 {
        return Err(ApiError::BadRequest("batch size exceeds maximum of 200".to_string()));
    }

    // De-duplicate before comparing counts below -- a repeated npub in the request is
    // harmless (it still resolves to one row) and must not trip the drift check.
    let requested_npubs: std::collections::HashSet<&str> =
        body.npubs.iter().map(String::as_str).collect();

    // 3. Start the all-or-nothing transaction
    let mut tx = pool.begin().await.map_err(ApiError::Db)?;

    // 4. Re-run eligibility server-side with FOR UPDATE lock
    let eligible = sqlx::query!(
        r#"
        SELECT u.id, u.npub FROM users u
         WHERE u.npub = ANY($2)
           AND u.is_lawyer = true
           AND u.approval_status IN ('pending', 'rejected')
           AND GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at)) 
                 < NOW() - make_interval(days => $1::int)
         FOR UPDATE
        "#,
        days as i32,
        &body.npubs[..]
    )
    .fetch_all(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    // 5. Fail closed if the snapshot drifted
    if eligible.len() != requested_npubs.len() {
        return Err(ApiError::Conflict(
            "Selected accounts are no longer eligible for cleanup; please reload the list and try again".to_string()
        ));
    }

    // 6. Execute the cascade for each locked row
    for row in &eligible {
        delete_user_cascade(&mut tx, row.id).await?;
    }

    // 7. Commit the transaction
    tx.commit().await.map_err(ApiError::Db)?;

    // 8. Fire-and-forget audit log (log_event swallows its own errors; never fails the request)
    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "account_admin.inactive_lawyers_bulk_deleted",
            severity: "warning",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "[redacted]",
            details: Some(json!({
                "deleted_count": eligible.len(),
                "inactive_days": days,
                "npubs": body.npubs
            })),
        },
    )
    .await;

    // 9. Respond
    Ok(HttpResponse::Ok().json(json!({
        "status": "ok",
        "deleted_count": eligible.len()
    })))
}