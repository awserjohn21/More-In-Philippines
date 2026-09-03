use actix_web::{web, HttpResponse};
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

/// Every column the three queries below return, aliased `s` for the submission.
///
/// One constant rather than three inline lists: they had already drifted apart once, and a
/// column added to the INSERT's RETURNING but not to the list query is the kind of gap that
/// only shows up as a missing field in the UI.
///
/// `cu.npub` is an inner join, so it can never actually be NULL — the struct field stays
/// `Option` anyway because that costs nothing and keeps the type stable if the join is ever
/// relaxed to a LEFT JOIN for deleted accounts.
const SUBMISSION_COLUMNS: &str = "
    s.id,
    s.client_id,
    s.lawyer_id,
    s.certificate_key,
    s.status,
    s.reviewer_notes,
    s.created_at,
    s.updated_at,
    s.classification_label,
    s.classification_confidence,
    s.processing_state,
    s.form_data,
    cu.npub AS client_npub
    ";

pub async fn create_screening_submission(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateSubmissionRequest>,
) -> Result<HttpResponse, ApiError> {
    if claims.role != "client" {
        return Err(ApiError::Forbidden(
            "Only clients can create screening submissions".into(),
        ));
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
        return Err(ApiError::BadRequest(
            "Assigned lawyer does not exist".into(),
        ));
    }

    // Client note is accepted for API compatibility but not persisted in this phase.
    let _client_note = payload.note.as_deref();

    // Insert, then re-select through the join. RETURNING only sees the inserted table's own
    // columns, so it cannot produce `cu.npub` — and every query decoding into
    // `ScreeningSubmission` must return each of its fields by name or `try_get` fails at
    // runtime with ColumnNotFound.
    let query = format!(
        "WITH inserted AS (
            INSERT INTO screening_submissions (
                client_id,
                lawyer_id,
                certificate_key,
                status,
                ml_model_version,
                processing_state
            )
            VALUES ($1, $2, $3, 'pending', $4, 'queued')
            RETURNING *
        )
        SELECT {SUBMISSION_COLUMNS}
        FROM inserted s
        JOIN users cu ON cu.id = s.client_id",
    );

    let result = sqlx::query_as::<_, ScreeningSubmission>(&query)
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
) -> Result<HttpResponse, ApiError> {
    let role = query.role.trim().to_lowercase();
    if role != "client" && role != "lawyer" {
        return Err(ApiError::BadRequest(
            "role must be either 'client' or 'lawyer'".into(),
        ));
    }

    if role != claims.role {
        return Err(ApiError::Forbidden(
            "Requested role does not match your authenticated role".into(),
        ));
    }

    if let Some(status) = &query.status {
        if !is_valid_status(status) {
            return Err(ApiError::BadRequest("Invalid status filter".into()));
        }
    }

    let mut qb = QueryBuilder::<Postgres>::new(format!(
        "SELECT
            {SUBMISSION_COLUMNS}
        FROM screening_submissions s
        JOIN users cu ON cu.id = s.client_id
        WHERE ",
    ));

    if role == "client" {
        qb.push("s.client_id = ").push_bind(claims.user_id);
    } else {
        qb.push("s.lawyer_id = ").push_bind(claims.user_id);
    }

    if let Some(status) = &query.status {
        qb.push(" AND s.status = ").push_bind(status);
    }

    qb.push(" ORDER BY s.created_at DESC");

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
) -> Result<HttpResponse, ApiError> {
    if claims.role != "lawyer" {
        return Err(ApiError::Forbidden(
            "Only lawyers can update screening decisions".into(),
        ));
    }

    let status = payload.status.trim().to_lowercase();
    if status != "approved" && status != "rejected" {
        return Err(ApiError::BadRequest(
            "status must be 'approved' or 'rejected'".into(),
        ));
    }

    let submission_id = path.into_inner();

    // Same join-after-write shape as the insert. One statement rather than a transaction: the
    // CTE's UPDATE and the SELECT that reads it back are atomic already. If the WHERE matches
    // nothing the CTE is empty, the SELECT returns no rows, and `fetch_one` still yields
    // RowNotFound — so the 404 below behaves exactly as before.
    let query = format!(
        "WITH updated AS (
            UPDATE screening_submissions
            SET
                status = $1,
                reviewer_notes = $2,
                updated_at = NOW()
            WHERE id = $3
              AND lawyer_id = $4
              AND status = 'pending'
            RETURNING *
        )
        SELECT {SUBMISSION_COLUMNS}
        FROM updated s
        JOIN users cu ON cu.id = s.client_id",
    );

    let result = sqlx::query_as::<_, ScreeningSubmission>(&query)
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
