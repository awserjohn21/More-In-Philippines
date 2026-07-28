use actix_web::{web, HttpRequest, HttpResponse};
use tracing::{error, warn};

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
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
///
/// Auth is *optional* rather than required, because this is part of the signup flow:
/// a first-time applicant has no session yet, and the submission is linked by npub (or
/// left unlinked entirely). But the privileged side effects below — the attempt cap and
/// the `rejected` -> `pending` requeue — must never be driven by a client-supplied npub,
/// since lawyer npubs are public on Nostr by design. Those are gated on a bearer token
/// proving the caller *is* the user being mutated. A genuine resubmit-after-rejection
/// always has a session (it happens from /profile), so requiring one there costs nothing.
pub async fn create_affidavit_submission(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateAffidavitSubmissionRequest>,
) -> Result<HttpResponse, ApiError> {
    if payload.affidavit_key.trim().is_empty() {
        return Err(ApiError::BadRequest("affidavit_key is required".into()));
    }
    if payload.id_card_key.trim().is_empty() {
        return Err(ApiError::BadRequest("id_card_key is required".into()));
    }
    if payload.full_name.trim().is_empty() {
        return Err(ApiError::BadRequest("full_name is required".into()));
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
            Ok(None) => {
                return Err(ApiError::BadRequest("User not found for the provided npub".into()))
            }
            Err(e) => {
                error!(error = ?e, "db error looking up user by npub");
                return Err(ApiError::Db(e));
            }
        },
    };

    // Identity proven by a bearer token, if one was sent. Absent/invalid is not an error
    // here — it just means "anonymous signup submission" (see the doc comment above).
    let authenticated_user_id: Option<i32> = check_auth_bearer(&req).ok().map(|c| c.user_id);

    // Enforce the resubmission cap and, for a lawyer resubmitting after rejection,
    // requeue them for review — otherwise the new submission would sit under a
    // stale `rejected` approval_status forever. Both are gated on the caller having
    // proven they are this user.
    if let Some(id) = lawyer_id {
        let is_self = authenticated_user_id == Some(id);

        let current_status = sqlx::query_scalar::<_, String>(
            "SELECT approval_status FROM users WHERE id = $1"
        )
        .bind(id)
        .fetch_one(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "DB error reading approval status");
            ApiError::Db(e)
        })?;

        // Resubmitting against a rejected account is the sensitive path: it clears the
        // Super Admin's decision. Refuse unless the caller authenticated as that user,
        // otherwise anyone knowing a public npub could un-reject them or burn their
        // attempt budget and pollute the history the reviewer sees.
        if current_status == "rejected" && !is_self {
            warn!(
                lawyer_id = id,
                authenticated = ?authenticated_user_id,
                "[AFFIDAVIT] blocked unauthenticated resubmission against a rejected account"
            );
            return Err(ApiError::Forbidden(
                "You must be signed in as this lawyer to resubmit after a rejection.".into(),
            ));
        }

        // The cap applies to every linked submission, authenticated or not — gating it on
        // `is_self` would let an anonymous caller spam unlimited rows against someone
        // else's npub and flood the reviewer's history.
        let attempt_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM affidavit_screening_submissions WHERE lawyer_id = $1"
        )
        .bind(id)
        .fetch_one(pool.get_ref())
        .await;

        match attempt_count {
            Ok(count) if count >= MAX_AFFIDAVIT_ATTEMPTS => {
                return Ok(HttpResponse::Conflict().json(serde_json::json!({
                    "error": "You've reached the maximum number of affidavit submission attempts. Please contact support for manual review.",
                    "code": "RESUBMIT_LIMIT_REACHED"
                })));
            }
            Ok(_) => {}
            Err(e) => {
                error!(error = ?e, "DB error counting affidavit submissions");
                return Err(ApiError::Db(e));
            }
        }

        // Clearing the Super Admin's decision, on the other hand, requires proof of
        // identity — this is the write the `rejected` guard above exists to protect.
        if is_self {
            if let Err(e) = sqlx::query!(
                "UPDATE users SET approval_status = 'pending', reviewed_at = NULL
                 WHERE id = $1 AND approval_status = 'rejected'",
                id
            )
            .execute(pool.get_ref())
            .await
            {
                error!(error = ?e, "DB error requeuing lawyer for review");
                return Err(ApiError::Db(e));
            }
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

    let submission = result.map_err(|e| {
        error!(error = ?e, "failed to create affidavit submission");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(submission))
}

/// GET /affidavit_screening/submissions
/// Lawyer lists their own affidavit submissions, optionally filtered by status.
/// No auth required — uses npub query param to identify the lawyer when available.
pub async fn list_affidavit_submissions(
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListAffidavitQuery>,
) -> Result<HttpResponse, ApiError> {
    if query.npub.trim().is_empty() {
        return Err(ApiError::BadRequest("npub query parameter is required".into()));
    }

    let user_id: i32 = match sqlx::query_scalar::<_, i32>(
        "SELECT id FROM users WHERE npub = $1"
    )
    .bind(query.npub.trim())
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(id)) => id,
        Ok(None) => return Err(ApiError::BadRequest("User not found".into())),
        Err(e) => {
            error!(error = ?e, "db error looking up user by npub");
            return Err(ApiError::Db(e));
        }
    };

    if let Some(status) = &query.status {
        if !is_valid_status(status) {
            return Err(ApiError::BadRequest("Invalid status filter".into()));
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

    let submissions = result.map_err(|e| {
        error!(error = ?e, "failed to list affidavit submissions");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(submissions))
}

/// GET /affidavit_screening/submissions/{id}
/// Fetch a single submission by ID.
pub async fn get_affidavit_submission(
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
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
        Ok(submission) => Ok(HttpResponse::Ok().json(submission)),
        Err(sqlx::Error::RowNotFound) => {
            Err(ApiError::NotFound("Submission not found".into()))
        }
        Err(e) => {
            error!(error = ?e, "failed to fetch affidavit submission");
            Err(ApiError::Db(e))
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
) -> Result<HttpResponse, ApiError> {
    let submission_id = path.into_inner();

    sqlx::query!(
        "UPDATE affidavit_screening_submissions SET selfie_key = $1 WHERE id = $2",
        body.selfie_key,
        submission_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to update selfie_key");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}
