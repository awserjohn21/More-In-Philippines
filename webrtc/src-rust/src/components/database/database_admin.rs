use actix_web::{web, HttpResponse, HttpRequest, Responder};
use tracing::error;

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::errors::ApiError;
use crate::components::structs::auth::UserInfo;
use crate::components::structs::database::{RoomInfo, DataInfo, RequestApproval, UpdatePaymentSettingsRequest, UpdatePracticeAreasRequest};
use crate::components::services::message_crypto;

/// Fetches information for the currently authenticated user.
///
/// Returns a JSON response containing the user's ID, npub, and lawyer status.
/// Requires a valid Bearer token.
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

    // Select directly (not via the shared UserInfo struct) so we can include the
    // payment columns the Lightning tab prefills without touching UserInfo's other callers.
        let result = sqlx::query_as!(UserInfo,
        "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url, lightning_contact, consultation_fee_sats, onchain_address FROM users WHERE npub = $1",
        claims.sub
    )
    .fetch_one(pool.get_ref())
    .await;

    let user = match result {
        Ok(user) => user,
        Err(sqlx::Error::RowNotFound) => return Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, "failed to fetch user info");
            return Err(ApiError::Db(e));
        }
    };

    // BTCPay store config for the Wallet tab. Fetched separately so UserInfo (used by
    // several other endpoints) stays untouched. The API key itself is NEVER returned —
    // only a `btcpay_configured` boolean derived from whether an encrypted key exists.
    let btcpay = sqlx::query!(
        r#"SELECT btcpay_url,
                  btcpay_store_id,
                  (btcpay_api_key_enc IS NOT NULL) AS "btcpay_configured!"
           FROM users WHERE npub = $1"#,
        claims.sub
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to fetch user btcpay config");
        ApiError::Db(e)
    })?;

    // Practice areas for the Account settings tab, which must treat the DB (not the lawyer's
    // Nostr `specialization` field) as the source of truth. Fetched separately for the same
    // reason as btcpay above — UserInfo is shared with other callers that don't need this.
    let practice_areas = sqlx::query!(
        "SELECT practice_area FROM lawyer_practice_areas WHERE lawyer_id = $1 ORDER BY practice_area",
        user.id
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to fetch user practice areas");
        ApiError::Db(e)
    })?
    .into_iter()
    .map(|row| row.practice_area)
    .collect::<Vec<String>>();

    // Merge the BTCPay fields and practice areas onto the serialized UserInfo without
    // changing its struct.
    let mut user_json = serde_json::to_value(&user).unwrap_or_else(|_| serde_json::json!({}));
    if let Some(obj) = user_json.as_object_mut() {
        obj.insert("btcpay_url".into(), serde_json::json!(btcpay.btcpay_url));
        obj.insert("btcpay_store_id".into(), serde_json::json!(btcpay.btcpay_store_id));
        obj.insert("btcpay_configured".into(), serde_json::json!(btcpay.btcpay_configured));
        obj.insert("practice_areas".into(), serde_json::json!(practice_areas));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "user": user_json })))
}

/// Updates the authenticated lawyer's Lightning payment settings (payout wallet + fee).
///
/// Owner-scoped: the row is selected by `claims.user_id`, never a client-supplied id.
/// The paywall reads these columns when generating a booking invoice. Lawyer-gated at the
/// route level (`require_approved_lawyer_role`). Requires a valid Bearer token.
pub async fn update_payment_settings(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    body: web::Json<UpdatePaymentSettingsRequest>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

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
    // NOTE: onchain_address is DORMANT (on-chain now uses the lawyer's BTCPay store,
    // see below). Kept only so legacy values aren't wiped mid-transition; COALESCE'd
    // in the UPDATE so omitting it preserves any existing value.
    if let Some(a) = &onchain_address {
        if a.len() < 26 || a.len() > 90 {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "That doesn't look like a valid Bitcoin address.",
                "code": "INVALID_ONCHAIN_ADDRESS",
                "details": {}
            }));
        }
    }

    // Lawyer's own BTCPay store: base URL + store ID are non-secret; empty clears them.
    let btcpay_url = body
        .btcpay_url
        .as_ref()
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty());

    let btcpay_store_id = body
        .btcpay_store_id
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(u) = &btcpay_url {
        if !(u.starts_with("http://") || u.starts_with("https://")) {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "BTCPay Server URL must start with http:// or https://.",
                "code": "INVALID_BTCPAY_URL",
                "details": {}
            }));
        }
    }

    // API key is a bearer secret: encrypt at rest (AES-256-GCM) as `nonce || ciphertext`.
    // Write-only — an omitted/empty key leaves the stored value untouched (COALESCE below),
    // so saving other settings never wipes a previously configured key.
    let btcpay_api_key_enc: Option<Vec<u8>> = match body
        .btcpay_api_key
        .as_ref()
        .map(|k| k.trim())
        .filter(|k| !k.is_empty())
    {
        Some(key_plain) => {
            let enc_key = match message_crypto::load_key() {
                Ok(k) => k,
                Err(e) => {
                    error!(error = ?e, "CHAT_ENCRYPTION_KEY unavailable; cannot encrypt BTCPay API key");
                    return HttpResponse::InternalServerError().json(serde_json::json!({
                        "error": "Server is misconfigured for storing secrets.",
                        "code": "CRYPTO_KEY_UNAVAILABLE",
                        "details": {}
                    }));
                }
            };
            match message_crypto::encrypt_message(&enc_key, key_plain) {
                // encrypt_message returns (ciphertext, nonce); store nonce first so the
                // paywall can split the fixed 12-byte prefix back off on decrypt.
                Ok((ciphertext, nonce)) => {
                    let mut enc = nonce;
                    enc.extend_from_slice(&ciphertext);
                    Some(enc)
                }
                Err(e) => {
                    error!(error = ?e, "failed to encrypt BTCPay API key");
                    return HttpResponse::InternalServerError().json(serde_json::json!({
                        "error": "Failed to secure the BTCPay API key.",
                        "code": "CRYPTO_ENCRYPT_FAILED",
                        "details": {}
                    }));
                }
            }
        }
        None => None,
    };

    let result = sqlx::query!(
        "UPDATE users
         SET lightning_contact = $1,
             consultation_fee_sats = COALESCE($2, consultation_fee_sats),
             onchain_address = COALESCE($3, onchain_address),
             btcpay_url = $4,
             btcpay_store_id = $5,
             btcpay_api_key_enc = COALESCE($6, btcpay_api_key_enc)
         WHERE id = $7
         RETURNING id",
        lightning_contact,
        body.consultation_fee_sats,
        onchain_address,
        btcpay_url,
        btcpay_store_id,
        btcpay_api_key_enc,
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

/// Predefined practice-area vocabulary, mirrors `src/constants/practiceAreas.ts`.
const PRACTICE_AREAS: [&str; 8] = [
    "Corporate & M&A",
    "Litigation",
    "Family & Estate",
    "Real Estate",
    "Labor & Employment",
    "Immigration",
    "Criminal Defense",
    "Bankruptcy",
];

/// Replaces the authenticated lawyer's selected practice areas.
///
/// Owner-scoped: rows are keyed by `claims.user_id`, never a client-supplied id.
/// Lawyer-gated at the route level (`require_approved_lawyer_role`). Requires a valid
/// Bearer token. The frontend is responsible for also publishing the same list into the
/// lawyer's Nostr kind-0 `specialization` field.
pub async fn update_practice_areas(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    body: web::Json<UpdatePracticeAreasRequest>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

    if let Some(bad) = body
        .practice_areas
        .iter()
        .find(|area| !PRACTICE_AREAS.contains(&area.as_str()))
    {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": format!("Unknown practice area: {}", bad),
            "code": "INVALID_PRACTICE_AREA",
            "details": {}
        }));
    }

    let mut tx = match pool.begin().await {
        Ok(tx) => tx,
        Err(e) => {
            eprintln!("Failed to start transaction for practice areas update: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to update practice areas.",
                "code": "DB_ERROR",
                "details": {}
            }));
        }
    };

    if let Err(e) = sqlx::query!(
        "DELETE FROM lawyer_practice_areas WHERE lawyer_id = $1",
        claims.user_id
    )
    .execute(&mut *tx)
    .await
    {
        eprintln!("Failed to clear practice areas: {:?}", e);
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "Failed to update practice areas.",
            "code": "DB_ERROR",
            "details": {}
        }));
    }

    for area in &body.practice_areas {
        if let Err(e) = sqlx::query!(
            "INSERT INTO lawyer_practice_areas (lawyer_id, practice_area) VALUES ($1, $2)",
            claims.user_id,
            area
        )
        .execute(&mut *tx)
        .await
        {
            eprintln!("Failed to insert practice area: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to update practice areas.",
                "code": "DB_ERROR",
                "details": {}
            }));
        }
    }

    if let Err(e) = tx.commit().await {
        eprintln!("Failed to commit practice areas update: {:?}", e);
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "Failed to update practice areas.",
            "code": "DB_ERROR",
            "details": {}
        }));
    }

    HttpResponse::Ok().json(serde_json::json!({ "message": "Practice areas updated" }))
}

/// Fetches the room associated with the authenticated user.
///
/// Returns room details (ID, name, user count, active status) in JSON format.
/// Requires a valid Bearer token.
pub async fn get_user_room(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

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
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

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
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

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
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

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
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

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