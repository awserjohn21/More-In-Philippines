<<<<<<< HEAD
use actix_web::{web, HttpResponse};
=======
use actix_web::{web, HttpRequest, HttpResponse, Responder};
>>>>>>> origin/main
use sqlx::{Postgres, QueryBuilder};
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;
use crate::components::structs::screening::{
    CreateSubmissionRequest, ListSubmissionsQuery, ScreeningSubmission, UpdateDecisionRequest,
};

fn is_valid_status(status: &str) -> bool {
    matches!(status, "pending" | "approved" | "rejected")
}

pub async fn create_screening_submission(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateSubmissionRequest>,
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

>>>>>>> origin/main
    if claims.role != "client" {
        return Err(ApiError::Forbidden("Only clients can create screening submissions".into()));
    }

    if payload.certificate_key.trim().is_empty() {
        return Err(ApiError::BadRequest("certificate_key is required".into()));
    }

    let lawyer_exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM users WHERE id = $1 AND is_lawyer = true",
    )
    .bind(payload.lawyer_id)
    .fetch_one(pool.get_ref())
    .await
    .map(|count| count > 0)
    .map_err(|e| {
        error!(error = ?e, "failed to validate lawyer");
        ApiError::Db(e)
    })?;

    if !lawyer_exists {
        return Err(ApiError::BadRequest("Assigned lawyer does not exist".into()));
    }

    // Client note is accepted for API compatibility but not persisted in this phase.
    let _client_note = payload.note.as_deref();

    let result = sqlx::query_as::<_, ScreeningSubmission>(
        "INSERT INTO screening_submissions (
            client_id,
            lawyer_id,
            certificate_key,
            status,
            ml_model_version,
            processing_state
        )
        VALUES ($1, $2, $3, 'pending', $4, 'queued')
        RETURNING
            id,
            client_id,
            lawyer_id,
            certificate_key,
            status,
            reviewer_notes,
            created_at,
            updated_at,
            classification_label,
            classification_confidence,
            processing_state",
    )
    .bind(claims.user_id)
    .bind(payload.lawyer_id)
    .bind(payload.certificate_key.trim())
    .bind("gemma-4-e2b-it")
    .fetch_one(pool.get_ref())
    .await;

    let submission = result.map_err(|e| {
        error!(error = ?e, "failed to create screening submission");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(submission))
}

pub async fn list_screening_submissions(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListSubmissionsQuery>,
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };

>>>>>>> origin/main
    let role = query.role.trim().to_lowercase();
    if role != "client" && role != "lawyer" {
        return Err(ApiError::BadRequest("role must be either 'client' or 'lawyer'".into()));
    }

    if role != claims.role {
        return Err(ApiError::Forbidden("Requested role does not match your authenticated role".into()));
    }

    if let Some(status) = &query.status {
        if !is_valid_status(status) {
            return Err(ApiError::BadRequest("Invalid status filter".into()));
        }
    }

    let mut qb = QueryBuilder::<Postgres>::new(
        "SELECT
            id,
            client_id,
            lawyer_id,
            certificate_key,
            status,
            reviewer_notes,
            created_at,
            updated_at,
            classification_label,
            classification_confidence,
            processing_state
        FROM screening_submissions
        WHERE ",
    );

    if role == "client" {
        qb.push("client_id = ").push_bind(claims.user_id);
    } else {
        qb.push("lawyer_id = ").push_bind(claims.user_id);
    }

    if let Some(status) = &query.status {
        qb.push(" AND status = ").push_bind(status);
    }

    qb.push(" ORDER BY created_at DESC");

    let result = qb
        .build_query_as::<ScreeningSubmission>()
        .fetch_all(pool.get_ref())
        .await;

    let submissions = result.map_err(|e| {
        error!(error = ?e, "failed to list screening submissions");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(submissions))
}

pub async fn update_screening_decision(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
    payload: web::Json<UpdateDecisionRequest>,
<<<<<<< HEAD
) -> Result<HttpResponse, ApiError> {
=======
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return Err(ApiError::Unauthorized(e.to_string())),
    };
>>>>>>> origin/main

    if claims.role != "lawyer" {
        return Err(ApiError::Forbidden("Only lawyers can update screening decisions".into()));
    }

    let status = payload.status.trim().to_lowercase();
    if status != "approved" && status != "rejected" {
        return Err(ApiError::BadRequest("status must be 'approved' or 'rejected'".into()));
    }

    let submission_id = path.into_inner();

    let result = sqlx::query_as::<_, ScreeningSubmission>(
        "UPDATE screening_submissions
        SET
            status = $1,
            reviewer_notes = $2,
            updated_at = NOW()
        WHERE id = $3
          AND lawyer_id = $4
          AND status = 'pending'
        RETURNING
            id,
            client_id,
            lawyer_id,
            certificate_key,
            status,
            reviewer_notes,
            created_at,
            updated_at,
            classification_label,
            classification_confidence,
            processing_state",
    )
    .bind(status)
    .bind(payload.reviewer_notes.as_deref())
    .bind(submission_id)
    .bind(claims.user_id)
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(submission) => Ok(HttpResponse::Ok().json(submission)),
        Err(sqlx::Error::RowNotFound) => Err(ApiError::NotFound(
            "Submission not found or already reviewed".into(),
        )),
        Err(e) => {
            error!(error = ?e, "failed to update screening decision");
            Err(ApiError::Db(e))
        }
    }
}
