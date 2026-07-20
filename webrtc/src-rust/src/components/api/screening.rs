use actix_web::{web, HttpRequest, HttpResponse, Responder};
use sqlx::{Postgres, QueryBuilder};

use crate::components::authentication::global_auth::claims_from_req;
use crate::components::structs::screening::{
    CreateSubmissionRequest, ListSubmissionsQuery, ScreeningSubmission, UpdateDecisionRequest,
};

fn is_valid_status(status: &str) -> bool {
    matches!(status, "pending" | "approved" | "rejected")
}

pub async fn create_screening_submission(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateSubmissionRequest>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

    if claims.role != "client" {
        return HttpResponse::Forbidden().body("Only clients can create screening submissions");
    }

    if payload.certificate_key.trim().is_empty() {
        return HttpResponse::BadRequest().body("certificate_key is required");
    }

    let lawyer_exists = match sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM users WHERE id = $1 AND is_lawyer = true",
    )
    .bind(payload.lawyer_id)
    .fetch_one(pool.get_ref())
    .await
    {
        Ok(count) => count > 0,
        Err(e) => {
            eprintln!("Failed to validate lawyer: {:?}", e);
            return HttpResponse::InternalServerError().body("Database error");
        }
    };

    if !lawyer_exists {
        return HttpResponse::BadRequest().body("Assigned lawyer does not exist");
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

    match result {
        Ok(submission) => HttpResponse::Ok().json(submission),
        Err(e) => {
            eprintln!("Failed to create screening submission: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

pub async fn list_screening_submissions(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListSubmissionsQuery>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

    let role = query.role.trim().to_lowercase();
    if role != "client" && role != "lawyer" {
        return HttpResponse::BadRequest().body("role must be either 'client' or 'lawyer'");
    }

    if role != claims.role {
        return HttpResponse::Forbidden().body("Requested role does not match your authenticated role");
    }

    if let Some(status) = &query.status {
        if !is_valid_status(status) {
            return HttpResponse::BadRequest().body("Invalid status filter");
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

    match result {
        Ok(submissions) => HttpResponse::Ok().json(submissions),
        Err(e) => {
            eprintln!("Failed to list screening submissions: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

pub async fn update_screening_decision(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
    payload: web::Json<UpdateDecisionRequest>,
) -> impl Responder {
    let claims = match claims_from_req(&req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };

    if claims.role != "lawyer" {
        return HttpResponse::Forbidden().body("Only lawyers can update screening decisions");
    }

    let status = payload.status.trim().to_lowercase();
    if status != "approved" && status != "rejected" {
        return HttpResponse::BadRequest().body("status must be 'approved' or 'rejected'");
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
        Ok(submission) => HttpResponse::Ok().json(submission),
        Err(sqlx::Error::RowNotFound) => {
            HttpResponse::NotFound().body("Submission not found or already reviewed")
        }
        Err(e) => {
            eprintln!("Failed to update screening decision: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}
