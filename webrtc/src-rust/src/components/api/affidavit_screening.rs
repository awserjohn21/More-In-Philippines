use actix_web::{web, HttpResponse, Responder};

use crate::components::structs::affidavit::{
    AffidavitScreeningSubmission, CreateAffidavitSubmissionRequest, ListAffidavitQuery,
};
use crate::components::structs::auth::SelfieKeyRequest;

fn is_valid_status(status: &str) -> bool {
    matches!(status, "pending" | "approved" | "rejected")
}

/// Total submission attempts (initial + resubmissions) allowed per lawyer before
/// self-service resubmission locks out and they must go through support instead.
const MAX_AFFIDAVIT_ATTEMPTS: i64 = 3;

/// POST /affidavit_screening/submissions
/// Lawyer submits a signed/notarized affidavit scan for AI screening.
/// No auth required — this is part of the signup flow. The lawyer is identified by npub.
pub async fn create_affidavit_submission(
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateAffidavitSubmissionRequest>,
) -> impl Responder {
    if payload.affidavit_key.trim().is_empty() {
        return HttpResponse::BadRequest().body("affidavit_key is required");
    }
    if payload.id_card_key.trim().is_empty() {
        return HttpResponse::BadRequest().body("id_card_key is required");
    }
    if payload.full_name.trim().is_empty() {
        return HttpResponse::BadRequest().body("full_name is required");
    }

    // In the login-based flow, npub can link the submission to an existing user.
    // In the true signup flow, no user exists yet, so lawyer_id stays NULL.
    let lawyer_id: Option<i32> = match payload.npub.as_deref().map(str::trim) {
        Some("") | None => None,
        Some(npub) => match sqlx::query_scalar::<_, i32>(
            "SELECT id FROM users WHERE npub = $1"
        )
        .bind(npub)
        .fetch_optional(pool.get_ref())
        .await
        {
            Ok(Some(id)) => Some(id),
            Ok(None) => return HttpResponse::BadRequest().body("User not found for the provided npub"),
            Err(e) => {
                eprintln!("DB error looking up user by npub: {:?}", e);
                return HttpResponse::InternalServerError().body("Database error");
            }
        },
    };

    // Enforce the resubmission cap and, for a lawyer resubmitting after rejection,
    // requeue them for review — otherwise the new submission would sit under a
    // stale `rejected` approval_status forever.
    if let Some(id) = lawyer_id {
        let attempt_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM affidavit_screening_submissions WHERE lawyer_id = $1"
        )
        .bind(id)
        .fetch_one(pool.get_ref())
        .await;

        match attempt_count {
            Ok(count) if count >= MAX_AFFIDAVIT_ATTEMPTS => {
                return HttpResponse::Conflict().json(serde_json::json!({
                    "error": "You've reached the maximum number of affidavit submission attempts. Please contact support for manual review.",
                    "code": "RESUBMIT_LIMIT_REACHED"
                }));
            }
            Ok(_) => {}
            Err(e) => {
                eprintln!("DB error counting affidavit submissions: {:?}", e);
                return HttpResponse::InternalServerError().body("Database error");
            }
        }

        if let Err(e) = sqlx::query!(
            "UPDATE users SET approval_status = 'pending', reviewed_at = NULL
             WHERE id = $1 AND approval_status = 'rejected'",
            id
        )
        .execute(pool.get_ref())
        .await
        {
            eprintln!("DB error requeuing lawyer for review: {:?}", e);
            return HttpResponse::InternalServerError().body("Database error");
        }
    }

    let result = sqlx::query_as::<_, AffidavitScreeningSubmission>(
        "INSERT INTO affidavit_screening_submissions (
            lawyer_id,
            affidavit_key,
            id_card_key,
            full_name,
            country,
            address,
            lawyer_registry_website,
            status,
            ml_model_version,
            processing_state
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, 'queued')
        RETURNING
            id, lawyer_id, affidavit_key, id_card_key,
            full_name, country, address, lawyer_registry_website,
            status, reviewer_notes, created_at, updated_at,
            classification_label, classification_confidence,
            compliance_fields, processing_state",
    )
            .bind(lawyer_id)
    .bind(payload.affidavit_key.trim())
    .bind(payload.id_card_key.trim())
    .bind(payload.full_name.trim())
    .bind(payload.country.trim())
    .bind(payload.address.trim())
    .bind(payload.lawyer_registry_website.as_deref().map(str::trim))
    .bind("gemma-4-e2b-it")
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(submission) => HttpResponse::Ok().json(submission),
        Err(e) => {
            eprintln!("Failed to create affidavit submission: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

/// GET /affidavit_screening/submissions
/// Lawyer lists their own affidavit submissions, optionally filtered by status.
/// No auth required — uses npub query param to identify the lawyer when available.
pub async fn list_affidavit_submissions(
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListAffidavitQuery>,
) -> impl Responder {
    if query.npub.trim().is_empty() {
        return HttpResponse::BadRequest().body("npub query parameter is required");
    }

    let user_id: i32 = match sqlx::query_scalar::<_, i32>(
        "SELECT id FROM users WHERE npub = $1"
    )
    .bind(query.npub.trim())
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(id)) => id,
        Ok(None) => return HttpResponse::BadRequest().body("User not found"),
        Err(e) => {
            eprintln!("DB error looking up user by npub: {:?}", e);
            return HttpResponse::InternalServerError().body("Database error");
        }
    };

    if let Some(status) = &query.status {
        if !is_valid_status(status) {
            return HttpResponse::BadRequest().body("Invalid status filter");
        }
    }

    let base_sql = "SELECT
            id, lawyer_id, affidavit_key, id_card_key,
            full_name, country, address, lawyer_registry_website,
            status, reviewer_notes, created_at, updated_at,
            classification_label, classification_confidence,
            compliance_fields, processing_state
        FROM affidavit_screening_submissions
        WHERE lawyer_id = $1";

    let result = if let Some(status) = &query.status {
        let sql = format!("{base_sql} AND status = $2 ORDER BY created_at DESC");
        sqlx::query_as::<_, AffidavitScreeningSubmission>(&sql)
            .bind(user_id)
            .bind(status)
            .fetch_all(pool.get_ref())
            .await
    } else {
        let sql = format!("{base_sql} ORDER BY created_at DESC");
        sqlx::query_as::<_, AffidavitScreeningSubmission>(&sql)
            .bind(user_id)
            .fetch_all(pool.get_ref())
            .await
    };

    match result {
        Ok(submissions) => HttpResponse::Ok().json(submissions),
        Err(e) => {
            eprintln!("Failed to list affidavit submissions: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

/// GET /affidavit_screening/submissions/{id}
/// Fetch a single submission by ID.
pub async fn get_affidavit_submission(
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    let submission_id = path.into_inner();

    let result = sqlx::query_as::<_, AffidavitScreeningSubmission>(
        "SELECT
            id, lawyer_id, affidavit_key, id_card_key,
            full_name, country, address, lawyer_registry_website,
            status, reviewer_notes, created_at, updated_at,
            classification_label, classification_confidence,
            compliance_fields, processing_state
        FROM affidavit_screening_submissions
        WHERE id = $1",
    )
    .bind(submission_id)
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(submission) => HttpResponse::Ok().json(submission),
        Err(sqlx::Error::RowNotFound) => {
            HttpResponse::NotFound().body("Submission not found")
        }
        Err(e) => {
            eprintln!("Failed to fetch affidavit submission: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

/// PATCH /affidavit_screening/submissions/{id}/selfie
/// Updates the selfie key for a submission after face verification succeeds.
/// No auth required — called during the unauthenticated signup flow (same pattern as
/// create_affidavit_submission). The submission id is the only authorization needed.
pub async fn update_selfie_key(
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
    body: web::Json<SelfieKeyRequest>,
) -> impl Responder {
    let submission_id = path.into_inner();

    match sqlx::query!(
        "UPDATE affidavit_screening_submissions SET selfie_key = $1 WHERE id = $2",
        body.selfie_key,
        submission_id
    )
    .execute(pool.get_ref())
    .await
    {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })),
        Err(e) => {
            eprintln!("Failed to update selfie_key: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({ "error": "DB error" }))
        }
    }
}
