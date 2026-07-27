use actix_web::{web, HttpResponse, HttpRequest, Responder};
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::UserInfo;
use crate::components::structs::database::{RoomInfo, DataInfo, RequestApproval, UpdatePaymentSettingsRequest};
use crate::components::authentication::global_auth::claims_from_req;

/// Fetches information for the currently authenticated user.
///
/// Returns a JSON response containing the user's ID, npub, and lawyer status.
/// Requires a valid Bearer token.
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);

    // Select directly (not via the shared UserInfo struct) so we can include the
    // payment columns the Lightning tab prefills without touching UserInfo's other callers.
        let result = sqlx::query_as!(UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url, lightning_contact, consultation_fee_sats, onchain_address FROM users WHERE npub = $1",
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

/// Updates the authenticated lawyer's Lightning payment settings (payout wallet + fee).
///
/// Owner-scoped: the row is selected by `claims.user_id`, never a client-supplied id.
/// The paywall reads these columns when generating a booking invoice. Lawyer-gated at the
/// route level (`require_lawyer_role`). Requires a valid Bearer token.
pub async fn update_payment_settings(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    body: web::Json<UpdatePaymentSettingsRequest>,
) -> impl Responder {
    let claims = claims_from_req(&req);

    // Normalise wallet: trim, and treat an empty string as "clear it" (NULL).
    let lightning_contact = body
        .lightning_contact
        .as_ref()
        .map(|w| w.trim().to_string())
        .filter(|w| !w.is_empty());

    // Same normalisation for the on-chain payout address.
    let onchain_address = body
        .onchain_address
        .as_ref()
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty());

    // Fee is optional; when present it must be a sane positive amount.
    if let Some(fee) = body.consultation_fee_sats {
        if !(1..=100_000_000).contains(&fee) {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "Consultation fee must be between 1 and 100000000 sats.",
                "code": "INVALID_FEE",
                "details": {}
            }));
        }
    }

    // Light sanity check — Bitcoin addresses are ~26–62 chars (mirrors the
    // >= 26 lower bound send_onchain enforces before broadcasting).
    if let Some(a) = &onchain_address {
        if a.len() < 26 || a.len() > 90 {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "That doesn't look like a valid Bitcoin address.",
                "code": "INVALID_ONCHAIN_ADDRESS",
                "details": {}
            }));
        }
    }

    let result = sqlx::query!(
        "UPDATE users
         SET lightning_contact = $1,
             consultation_fee_sats = COALESCE($2, consultation_fee_sats),
             onchain_address = $3
         WHERE id = $4
         RETURNING id",
        lightning_contact,
        body.consultation_fee_sats,
        onchain_address,
        claims.user_id
    )
    .fetch_optional(pool.get_ref())
    .await;


    match result {
        Ok(Some(_)) => HttpResponse::Ok().json(serde_json::json!({ "message": "Payment settings updated" })),
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "User not found.",
            "code": "USER_NOT_FOUND",
            "details": {}
        })),
        Err(e) => {
            eprintln!("Failed to update payment settings: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to update payment settings.",
                "code": "DB_ERROR",
                "details": {}
            }))
        }
    }
}

/// Fetches the room associated with the authenticated user.
///
/// Returns room details (ID, name, user count, active status) in JSON format.
/// Requires a valid Bearer token.
pub async fn get_user_room(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);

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
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);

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
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);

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
/// Route is gated by `require_lawyer_role`; only the lawyer who owns the
/// approval request may approve it.
pub async fn approve_request(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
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
/// Route is gated by `require_lawyer_role`; only the lawyer who owns the
/// approval request may reject it.
pub async fn reject_request(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req);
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