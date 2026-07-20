use actix_web::{web, HttpResponse, HttpRequest};
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::UserInfo;
use crate::components::structs::database::{RoomInfo, DataInfo, RequestApproval};
use crate::components::authentication::global_auth::claims_from_req;

/// Fetches information for the currently authenticated user.
///
/// Returns a JSON response containing the user's ID, npub, and lawyer status.
/// Requires a valid Bearer token.
<<<<<<< HEAD
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
=======
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
>>>>>>> 3e5a6052b (Refactored authentication again while hardening require_lawyer_role and require_super_admin and fixing affected files)

    let result = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users WHERE npub = $1",
        claims.sub
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(user) => Ok(HttpResponse::Ok().json(serde_json::json!({ "user": user }))),
        Err(sqlx::Error::RowNotFound) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, "failed to fetch user info");
            Err(ApiError::Db(e))
        }
    }
}

/// Fetches the room associated with the authenticated user.
///
/// Returns room details (ID, name, user count, active status) in JSON format.
/// Requires a valid Bearer token.
<<<<<<< HEAD
pub async fn get_user_room(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
=======
pub async fn get_user_room(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
>>>>>>> 3e5a6052b (Refactored authentication again while hardening require_lawyer_role and require_super_admin and fixing affected files)

    let result = sqlx::query_as!(
        RoomInfo,
        "SELECT room_id, room_name, user_count, active FROM rooms WHERE room_id = $1",
        claims.user_id
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(room) => Ok(HttpResponse::Ok().json(room)),
        Err(sqlx::Error::RowNotFound) => Err(ApiError::NotFound("Room not found".into())),
        Err(e) => {
            error!(error = ?e, "failed to fetch user room");
            Err(ApiError::Db(e))
        }
    }
}

/// Fetches ticket data associated with the authenticated lawyer.
/// 
/// Returns a list of `DataInfo` objects (tickets) in JSON format.
/// Requires a valid Bearer token.
pub async fn get_data(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
>>>>>>> 3e5a6052b (Refactored authentication again while hardening require_lawyer_role and require_super_admin and fixing affected files)

    let result = sqlx::query_as!(
        DataInfo,
        "Select id, ticket_number, name, description, docs, image, lawyer_id, created_at::date as created_at from tickets WHERE lawyer_id = $1",
        claims.user_id
    ).
    fetch_all(pool.get_ref())
    .await;

    let tickets = result.map_err(|e| {
        error!(error = ?e, "database query failed while fetching tickets");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(tickets))
}

/// Fetches pending approval requests for the authenticated lawyer.
/// 
/// Returns a list of `RequestApproval` objects in JSON format.
/// Requires a valid Bearer token.
pub async fn fetch_approvals (
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
>>>>>>> 3e5a6052b (Refactored authentication again while hardening require_lawyer_role and require_super_admin and fixing affected files)

    let result = sqlx::query_as!(
        RequestApproval,
        "Select id, lawyer_id, document1, document2, status, created_at::date as created_at, updated_at::date as updated_at from approval WHERE lawyer_id = $1",
        claims.user_id
    ).
    fetch_all(pool.get_ref())
    .await;

    let approvals = result.map_err(|e| {
        error!(error = ?e, "database query failed while fetching approvals");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(approvals))
}

/// Approves a specific approval request.
///
/// Updates the request status to 'approved' and sets the `updated_at` timestamp.
/// Route is gated by `require_approved_lawyer_role`; only the lawyer who owns the
/// approval request may approve it.
pub async fn approve_request(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
>>>>>>> 3e5a6052b (Refactored authentication again while hardening require_lawyer_role and require_super_admin and fixing affected files)
    let approval_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE approval SET status = 'approved', updated_at = NOW()
         WHERE id = $1 AND lawyer_id = $2",
        approval_id,
        claims.user_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to approve request");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Approval request not found".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "message": "Approved" })))
}


/// Rejects a specific approval request.
///
/// Updates the request status to 'rejected' and sets the `updated_at` timestamp.
/// Route is gated by `require_approved_lawyer_role`; only the lawyer who owns the
/// approval request may reject it.
pub async fn reject_request(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
>>>>>>> 3e5a6052b (Refactored authentication again while hardening require_lawyer_role and require_super_admin and fixing affected files)
    let approval_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE approval SET status = 'rejected', updated_at = NOW()
         WHERE id = $1 AND lawyer_id = $2",
        approval_id,
        claims.user_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to reject request");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Approval request not found".into()));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "message": "Rejected" })))
}