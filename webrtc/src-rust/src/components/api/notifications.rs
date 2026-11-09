//! `/api/notifications` -- self-scoped read path for the client-facing notification bell.
//! Every route is scoped strictly to `claims.user_id`; there is no path/query parameter
//! naming another user, so there is no IDOR surface. Gated by `bearer_auth_middleware`
//! only (no extra role guard needed), same shape as `GET /api/account/badge`.
//! A user who cannot clear the bell's badge, or sees it return after marking all read, is
//! reporting a failure of `mark_all_notifications_read` below.

use actix_web::{web, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;
use crate::components::structs::notifications::NotificationItem;

const DEFAULT_LIMIT: i64 = 20;
const MAX_LIMIT: i64 = 100;

/// GET /api/notifications?limit=&offset=&unread=
///
/// Lists the caller's own notifications for the bell, newest first. `unread=true` returns only
/// unread ones, which is all the lawyer's bell shows: filtering in the browser after taking the
/// newest page would hide an unread notification once enough newer read ones piled up on top.
pub async fn list_notifications(
    claims: Claims,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse, ApiError> {
    let limit = query
        .get("limit")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    let offset = query
        .get("offset")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0)
        .max(0);
    let unread_only = query.get("unread").is_some_and(|v| v == "true");

    let result = sqlx::query_as::<_, NotificationItem>(
        "SELECT id, notif_type, title, body, reference_id, created_at, read_at
         FROM notifications
         WHERE recipient_user_id = $1
           AND ($4 = false OR read_at IS NULL)
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3",
    )
    .bind(claims.user_id)
    .bind(limit)
    .bind(offset)
    .bind(unread_only)
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = claims.user_id, "failed to list notifications");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(result))
}

/// GET /api/notifications/unread_count -> { "count": n }
pub async fn get_unread_count(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let count = sqlx::query_scalar!(
        "SELECT COUNT(*) FROM notifications WHERE recipient_user_id = $1 AND read_at IS NULL",
        claims.user_id
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = claims.user_id, "failed to count unread notifications");
        ApiError::Db(e)
    })?
    .unwrap_or(0);

    Ok(HttpResponse::Ok().json(serde_json::json!({ "count": count })))
}

/// POST /api/notifications/{id}/read
pub async fn mark_notification_read(
    claims: Claims,
    pool: web::Data<PgPool>,
    id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query!(
        "UPDATE notifications
         SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND recipient_user_id = $2",
        id.into_inner(),
        claims.user_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = claims.user_id, "failed to mark notification read");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Notification not found".into()));
    }

    Ok(HttpResponse::Ok().finish())
}

/// POST /api/notifications/read_all -> { "updated": n }
///
/// Marks every unread notification of the caller's as read, so the bell's badge can be cleared
/// in one request instead of one per row.
pub async fn mark_all_notifications_read(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query(
        "UPDATE notifications
         SET read_at = CURRENT_TIMESTAMP
         WHERE recipient_user_id = $1 AND read_at IS NULL",
    )
    .bind(claims.user_id)
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = claims.user_id, "failed to mark all notifications read");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "updated": result.rows_affected() })))
}
