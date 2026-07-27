use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::PgPool;
use tracing::error;

use base64::{engine::general_purpose, Engine as _};
use chrono::Utc;

use crate::components::api::aws::presign_document_key;
use crate::components::errors::ApiError;
use crate::components::services::badge_generator::generate_badge_image;
use crate::components::structs::auth::{
    AffidavitSubmissionHistoryItem, PendingLawyerItem, ReviewLawyerRequest,
};

/// Returns the image URL for Super Admin display.
///
/// TEMPORARY — AWS S3 DISABLED:
/// While PostgreSQL placeholder mode is active, image keys are base64 data URLs
/// (start with "data:"). These are returned directly — presigning makes no sense for
/// inline data. When S3 is restored, keys will be plain S3 object paths and the else
/// branch handles them via presigned GET URL (10-min expiry). No other code needs to
/// change on S3 restore.
async fn resolve_image_key(key: &Option<String>) -> Option<String> {
    match key.as_deref() {
        Some(k) if k.starts_with("data:") => Some(k.to_string()),
        Some(k) if !k.is_empty() => presign_document_key(k).await.ok(),
        _ => None,
    }
}

/// GET /api/superadmin/lawyers — returns all lawyer accounts with their approval status.
///
/// Auth is enforced by `super_admin_auth_middleware` on the enclosing scope.
pub async fn list_pending(_req: HttpRequest, pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query_as::<_, PendingLawyerItem>(
        "SELECT
            u.id AS user_id,
            u.npub,
            u.approval_status,
            u.rejection_feedback,
            u.reviewed_at,
            u.profile_pic_url,
            s.full_name,
            s.country,
            s.lawyer_registry_website,
            s.classification_label,
            s.classification_confidence,
            s.created_at,
            s.id AS submission_id,
            s.status AS submission_status,
            s.selfie_key,
            s.affidavit_key,
            s.id_card_key
         FROM users u
         LEFT JOIN LATERAL (
             SELECT id, full_name, country, lawyer_registry_website,
                    classification_label, classification_confidence,
                    created_at, status, selfie_key, affidavit_key, id_card_key
             FROM affidavit_screening_submissions
             WHERE lawyer_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         WHERE u.is_lawyer = true
         ORDER BY s.created_at DESC NULLS LAST, u.id DESC",
    )
    .fetch_all(pool.get_ref())
    .await;

    let items = result.map_err(|e| {
        error!(error = ?e, "DB error fetching pending lawyers");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(items))
}

/// GET /api/superadmin/lawyers/{npub} — returns full detail for one lawyer, including
/// presigned image URLs and their complete submission history (most recent first),
/// so a resubmission after rejection doesn't erase the prior attempt's context.
pub async fn get_detail(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();

    let user_row = sqlx::query!(
        "SELECT id, npub, approval_status, rejection_feedback, reviewed_at, profile_pic_url
         FROM users WHERE npub = $1",
        npub
    )
    .fetch_optional(pool.get_ref())
    .await;

    match result {
        Ok(Some(item)) => {
            let id_card_url   = resolve_image_key(&item.id_card_key).await;
            let affidavit_url = resolve_image_key(&item.affidavit_key).await;
            let selfie_url    = resolve_image_key(&item.selfie_key).await;

            Ok(HttpResponse::Ok().json(serde_json::json!({
                "user_id": item.user_id,
                "npub": item.npub,
                "approval_status": item.approval_status,
                "rejection_feedback": item.rejection_feedback,
                "reviewed_at": item.reviewed_at,
                "full_name": item.full_name,
                "country": item.country,
                "lawyer_registry_website": item.lawyer_registry_website,
                "classification_label": item.classification_label,
                "classification_confidence": item.classification_confidence,
                "created_at": item.created_at,
                "submission_id": item.submission_id,
                "submission_status": item.submission_status,
                "profile_pic_url": item.profile_pic_url,
                "id_card_url": id_card_url,
                "affidavit_url": affidavit_url,
                "selfie_url": selfie_url,
            })))
        }
        Ok(None) => Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, "DB error fetching lawyer detail");
            Err(ApiError::Db(e))
        }
    };

    let submissions_result = sqlx::query_as::<_, AffidavitSubmissionHistoryItem>(
        "SELECT id, status, reviewer_notes, full_name, country, lawyer_registry_website,
                classification_label, classification_confidence,
                created_at, affidavit_key, id_card_key, selfie_key
         FROM affidavit_screening_submissions
         WHERE lawyer_id = $1
         ORDER BY created_at DESC",
    )
    .bind(user.id)
    .fetch_all(pool.get_ref())
    .await;

    let submissions = match submissions_result {
        Ok(rows) => rows,
        Err(e) => {
            eprintln!("DB error fetching submission history: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }));
        }
    };

    let mut submission_history = Vec::with_capacity(submissions.len());
    let mut latest_urls: Option<(Option<String>, Option<String>, Option<String>)> = None;
    for s in &submissions {
        let id_card_url = resolve_image_key(&s.id_card_key).await;
        let affidavit_url = resolve_image_key(&s.affidavit_key).await;
        let selfie_url = resolve_image_key(&s.selfie_key).await;
        if latest_urls.is_none() {
            latest_urls = Some((id_card_url.clone(), affidavit_url.clone(), selfie_url.clone()));
        }
        submission_history.push(serde_json::json!({
            "id": s.id,
            "status": s.status,
            "reviewer_notes": s.reviewer_notes,
            "classification_label": s.classification_label,
            "classification_confidence": s.classification_confidence,
            "created_at": s.created_at,
            "id_card_url": id_card_url,
            "affidavit_url": affidavit_url,
            "selfie_url": selfie_url,
        }));
    }

    let latest_submission = submissions.first();
    let (id_card_url, affidavit_url, selfie_url) = latest_urls.unwrap_or((None, None, None));

    HttpResponse::Ok().json(serde_json::json!({
        "user_id": user.id,
        "npub": user.npub,
        "approval_status": user.approval_status,
        "rejection_feedback": user.rejection_feedback,
        "reviewed_at": user.reviewed_at,
        "full_name": latest_submission.map(|s| s.full_name.clone()),
        "country": latest_submission.map(|s| s.country.clone()),
        "lawyer_registry_website": latest_submission.and_then(|s| s.lawyer_registry_website.clone()),
        "classification_label": latest_submission.and_then(|s| s.classification_label.clone()),
        "classification_confidence": latest_submission.and_then(|s| s.classification_confidence),
        "created_at": latest_submission.map(|s| s.created_at),
        "submission_id": latest_submission.map(|s| s.id),
        "submission_status": latest_submission.map(|s| s.status.clone()),
        "profile_pic_url": user.profile_pic_url,
        "id_card_url": id_card_url,
        "affidavit_url": affidavit_url,
        "selfie_url": selfie_url,
        "submissions": submission_history,
    }))
}

/// Best-effort: generate and upsert a badge for the approved lawyer.
/// Failure is logged but does not affect the approval outcome.
async fn attempt_badge_generation(npub: &str, pool: &PgPool) {
    let result = sqlx::query!(
        "SELECT s.full_name, s.id AS submission_id
         FROM users u
         LEFT JOIN LATERAL (
             SELECT full_name, id
             FROM affidavit_screening_submissions
             WHERE lawyer_id = u.id
             ORDER BY created_at DESC
             LIMIT 1
         ) s ON true
         WHERE u.npub = $1",
        npub
    )
    .fetch_optional(pool)
    .await;

    let row = match result {
        Ok(Some(r)) => r,
        Ok(None) => {
            tracing::warn!(npub, "badge gen skipped: no user found");
            return;
        }
        Err(e) => {
            error!(error = ?e, npub, "badge gen failed (fetch)");
            return;
        }
    };

    let full_name = row.full_name.as_str();
    let image_bytes = generate_badge_image(full_name, npub, Utc::now());
    let b64 = general_purpose::STANDARD.encode(&image_bytes);
    let badge_data = format!("data:image/jpeg;base64,{}", b64);
    let submission_id = row.submission_id;

    if let Err(e) = sqlx::query!(
        "INSERT INTO lawyer_badges (npub, badge_image, submission_id, badge_version)
         VALUES ($1, $2, $3, 1)
         ON CONFLICT (npub) DO UPDATE
         SET badge_image   = EXCLUDED.badge_image,
             issued_at     = NOW(),
             badge_version = lawyer_badges.badge_version + 1",
        npub,
        badge_data,
        submission_id
    )
    .execute(pool)
    .await
    {
        error!(error = ?e, npub, "badge gen failed (upsert)");
    }
}

/// POST /api/superadmin/lawyers/{npub}/approve
pub async fn approve_lawyer(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
body: web::Json<ReviewLawyerRequest>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();

    if let Some(submission_id) = body.submission_id {
        if let Err(e) = sqlx::query!(
            "UPDATE affidavit_screening_submissions SET status = 'approved', updated_at = NOW() WHERE id = $1",
            submission_id
        )
        .execute(pool.get_ref())
        .await
        {
            error!(error = ?e, submission_id, "DB error approving submission");
            return Err(ApiError::Db(e));
        }
    }

    let result = sqlx::query!(
        "UPDATE users SET approval_status = 'approved', reviewed_at = NOW() WHERE npub = $1",
        npub
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error approving lawyer");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("User not found".into()));
    }

    attempt_badge_generation(&npub, pool.get_ref()).await;
    // Approval/rejection is surfaced to the lawyer via the existing
    // GET /api/lawyers/approval-status polling. The former Nostr NIP-04
    // DM notification was removed with the relay-based chat.
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Lawyer approved"
    })))
}

/// DELETE /api/superadmin/lawyers/{npub}/delete
///
/// rooms.room_id references users.id without CASCADE, so we must delete the
/// rooms row first inside a transaction before removing the user.
pub async fn delete_lawyer(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "DB error starting transaction");
        ApiError::Db(e)
    })?;

    // Resolve user id first
    let row = sqlx::query!(
        "SELECT id FROM users WHERE npub = $1 AND is_lawyer = true",
        npub
    )
    .fetch_optional(&mut *tx)
    .await;

    let user_id = match row {
        Ok(Some(r)) => r.id,
        Ok(None) => return Err(ApiError::NotFound("User not found".into())),
        Err(e) => {
            error!(error = ?e, "DB error looking up lawyer");
            return Err(ApiError::Db(e));
        }
    };

    // Remove the rooms row (no CASCADE on rooms_users_fk)
    sqlx::query!("DELETE FROM rooms WHERE room_id = $1", user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "DB error deleting room for lawyer");
            ApiError::Db(e)
        })?;

    // Delete the user (all other FK constraints on users.id have CASCADE or SET NULL)
    sqlx::query!("DELETE FROM users WHERE id = $1", user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            error!(error = ?e, user_id, "DB error deleting lawyer");
            ApiError::Db(e)
        })?;

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "DB error committing delete");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// POST /api/superadmin/lawyers/{npub}/reject
pub async fn reject_lawyer(
    _req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<ReviewLawyerRequest>,
) -> Result<HttpResponse, ApiError> {
    let npub = path.into_inner();
    let feedback = body.feedback.as_deref().unwrap_or("");

<<<<<<< HEAD
    let result = sqlx::query!(
=======
    if let Some(submission_id) = body.submission_id {
        if let Err(e) = sqlx::query!(
            "UPDATE affidavit_screening_submissions SET status = 'rejected', reviewer_notes = $2, updated_at = NOW() WHERE id = $1",
            submission_id,
            feedback
        )
        .execute(pool.get_ref())
        .await
        {
            eprintln!("DB error rejecting submission {}: {:?}", submission_id, e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }));
        }
    }

    match sqlx::query!(
>>>>>>> 2c7998bfd (Add resubmission for rejected lawyers)
        "UPDATE users SET approval_status = 'rejected', rejection_feedback = $2, reviewed_at = NOW() WHERE npub = $1",
        npub,
        feedback
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error rejecting lawyer");
        ApiError::Db(e)
    })?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("User not found".into()));
    }

    // Rejection (with feedback) is surfaced via GET /api/lawyers/approval-status
    // polling. The former Nostr NIP-04 DM notification was removed with the
    // relay-based chat.
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "message": "Lawyer rejected"
    })))
}
