use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::PgPool;

use base64::{engine::general_purpose, Engine as _};
use chrono::Utc;

use crate::components::api::aws::presign_document_key;
use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::services::badge_generator::generate_badge_image;
use crate::components::services::dm_sender::spawn_approval_dm;
use crate::components::structs::auth::{PendingLawyerItem, ReviewLawyerRequest};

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

fn require_super_admin(req: &HttpRequest) -> Result<(), HttpResponse> {
    let claims = match check_auth_bearer(req) {
        Ok(c) => c,
        Err(resp) => return Err(resp),
    };
    if claims.role != "super_admin" {
        return Err(HttpResponse::Forbidden().json(serde_json::json!({
            "error": "Super admin access required",
            "code": "FORBIDDEN"
        })));
    }
    Ok(())
}

/// GET /api/superadmin/lawyers — returns all lawyer accounts with their approval status.
pub async fn list_pending(req: HttpRequest, pool: web::Data<PgPool>) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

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

    match result {
        Ok(items) => HttpResponse::Ok().json(items),
        Err(e) => {
            eprintln!("DB error fetching pending lawyers: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to fetch pending lawyers",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// GET /api/superadmin/lawyers/{npub} — returns full detail for one lawyer including presigned image URLs.
pub async fn get_detail(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let npub = path.into_inner();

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
         WHERE u.npub = $1",
    )
    .bind(npub)
    .fetch_optional(pool.get_ref())
    .await;

    match result {
        Ok(Some(item)) => {
            let id_card_url   = resolve_image_key(&item.id_card_key).await;
            let affidavit_url = resolve_image_key(&item.affidavit_key).await;
            let selfie_url    = resolve_image_key(&item.selfie_key).await;

            HttpResponse::Ok().json(serde_json::json!({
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
            }))
        }
        Ok(None) => HttpResponse::NotFound().json(serde_json::json!({
            "error": "User not found",
            "code": "NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error fetching lawyer detail: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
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
            eprintln!("Badge gen skipped: no user found for npub {}", npub);
            return;
        }
        Err(e) => {
            eprintln!("Badge gen failed (fetch): {:?}", e);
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
        eprintln!("Badge gen failed (upsert) for {}: {:?}", npub, e);
    }
}

/// POST /api/superadmin/lawyers/{npub}/approve
pub async fn approve_lawyer(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let npub = path.into_inner();

    match sqlx::query!(
        "UPDATE users SET approval_status = 'approved', reviewed_at = NOW() WHERE npub = $1",
        npub
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => {
            HttpResponse::NotFound().json(serde_json::json!({
                "error": "User not found",
                "code": "NOT_FOUND"
            }))
        }
        Ok(_) => {
            attempt_badge_generation(&npub, pool.get_ref()).await;
            spawn_approval_dm(
                npub.clone(),
                "Your Auto Drafter lawyer account has been approved. \
                 Log in to MIL - Offline to access your badge.".to_string(),
            );
            HttpResponse::Ok().json(serde_json::json!({
                "status": "ok",
                "message": "Lawyer approved"
            }))
        }
        Err(e) => {
            eprintln!("DB error approving lawyer: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}

/// DELETE /api/superadmin/lawyers/{npub}/delete
///
/// rooms.room_id references users.id without CASCADE, so we must delete the
/// rooms row first inside a transaction before removing the user.
pub async fn delete_lawyer(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }
    let npub = path.into_inner();

    let mut tx = match pool.begin().await {
        Ok(t) => t,
        Err(e) => {
            eprintln!("DB error starting transaction: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error", "code": "DB_ERROR"
            }));
        }
    };

    // Resolve user id first
    let row = sqlx::query!(
        "SELECT id FROM users WHERE npub = $1 AND is_lawyer = true",
        npub
    )
    .fetch_optional(&mut *tx)
    .await;

    let user_id = match row {
        Ok(Some(r)) => r.id,
        Ok(None) => return HttpResponse::NotFound().json(serde_json::json!({
            "error": "User not found", "code": "NOT_FOUND"
        })),
        Err(e) => {
            eprintln!("DB error looking up lawyer: {:?}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error", "code": "DB_ERROR"
            }));
        }
    };

    // Remove the rooms row (no CASCADE on rooms_users_fk)
    if let Err(e) = sqlx::query!("DELETE FROM rooms WHERE room_id = $1", user_id)
        .execute(&mut *tx)
        .await
    {
        eprintln!("DB error deleting room for lawyer {}: {:?}", user_id, e);
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "DB error", "code": "DB_ERROR"
        }));
    }

    // Delete the user (all other FK constraints on users.id have CASCADE or SET NULL)
    if let Err(e) = sqlx::query!("DELETE FROM users WHERE id = $1", user_id)
        .execute(&mut *tx)
        .await
    {
        eprintln!("DB error deleting lawyer {}: {:?}", user_id, e);
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "DB error", "code": "DB_ERROR"
        }));
    }

    if let Err(e) = tx.commit().await {
        eprintln!("DB error committing delete: {:?}", e);
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "DB error", "code": "DB_ERROR"
        }));
    }

    HttpResponse::Ok().json(serde_json::json!({ "status": "ok" }))
}

/// POST /api/superadmin/lawyers/{npub}/reject
pub async fn reject_lawyer(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<ReviewLawyerRequest>,
) -> impl Responder {
    if let Err(resp) = require_super_admin(&req) {
        return resp;
    }

    let npub = path.into_inner();
    let feedback = body.feedback.as_deref().unwrap_or("");

    match sqlx::query!(
        "UPDATE users SET approval_status = 'rejected', rejection_feedback = $2, reviewed_at = NOW() WHERE npub = $1",
        npub,
        feedback
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(r) if r.rows_affected() == 0 => {
            HttpResponse::NotFound().json(serde_json::json!({
                "error": "User not found",
                "code": "NOT_FOUND"
            }))
        }
        Ok(_) => {
            spawn_approval_dm(
                npub.clone(),
                format!(
                    "Your Auto Drafter lawyer account application was rejected. Reason: {}",
                    feedback
                ),
            );
            HttpResponse::Ok().json(serde_json::json!({
                "status": "ok",
                "message": "Lawyer rejected"
            }))
        }
        Err(e) => {
            eprintln!("DB error rejecting lawyer: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "DB error",
                "code": "DB_ERROR"
            }))
        }
    }
}
