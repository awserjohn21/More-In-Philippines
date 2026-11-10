use actix_web::{web, HttpRequest, HttpResponse};
use tracing::{error, warn};

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::structs::affidavit::{
    AffidavitScreeningSubmission, AffidavitStatusView, CreateAffidavitSubmissionRequest,
    ListAffidavitQuery,
};
use crate::components::structs::auth::SelfieKeyRequest;

fn is_valid_status(status: &str) -> bool {
    matches!(status, "pending" | "approved" | "rejected")
}

/// Total submission attempts (initial + resubmissions) allowed per lawyer before
/// self-service resubmission locks out and they must go through support instead.
const MAX_AFFIDAVIT_ATTEMPTS: i64 = 5;

/// Submissions since the lawyer's last approval: what the cap counts, so verifying again after an
/// approval starts afresh.
pub(crate) async fn attempts_since_approval<'e>(
    executor: impl sqlx::PgExecutor<'e>,
    id: i32,
) -> Result<i64, ApiError> {
    let (attempts,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM affidavit_screening_submissions
          WHERE lawyer_id = $1
            AND created_at > COALESCE(
                (SELECT max(created_at) FROM affidavit_screening_submissions
                  WHERE lawyer_id = $1 AND status = 'approved'),
                '-infinity')",
    )
    .bind(id)
    .fetch_one(executor)
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error counting affidavit submissions");
        ApiError::Db(e)
    })?;
    Ok(attempts)
}

/// How many more times a lawyer may submit before only support can review them.
pub(crate) fn attempts_left(attempts: i64) -> i64 {
    (MAX_AFFIDAVIT_ATTEMPTS - attempts).max(0)
}

/// How long after creation an *unlinked* (anonymous signup) submission may still have its
/// selfie key set. Long enough to finish face verification on a slow connection; short
/// enough that the window in which an attacker can guess a sequential id and overwrite a
/// genuine applicant's key stays small. Superseded once the capability token below lands.
const SELFIE_WINDOW_MINUTES: i32 = 15;

/// `classid` for this module's `pg_advisory_xact_lock(classid, objid)` calls.
///
/// Advisory lock keys live in a single database-wide namespace, so a bare row id as the
/// only key silently serializes against any unrelated feature that happens to lock the
/// same integer. Every feature taking an advisory lock must claim a distinct classid
/// constant and record it in the shared advisory-lock registry; `objid` is then free to
/// be a plain row id.
const ADVISORY_LOCK_CLASS_AFFIDAVIT_CAP: i32 = 4_100;

use crate::components::services::lawyer_scraper::is_covered_by_dedicated_integration;

const INSERT_SUBMISSION_SQL: &str = "INSERT INTO affidavit_screening_submissions (
        lawyer_id,
        affidavit_key,
        id_card_key,
        full_name,
        country,
        address,
        lawyer_registry_website,
        status,
        verified_registry_url,
        generic_verification_state,
        selfie_key,
        face_match_distance
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9, $10, $11)
    RETURNING
        id, lawyer_id, affidavit_key, id_card_key, full_name, country, address,
        lawyer_registry_website, status, reviewer_notes, created_at, updated_at,
        face_match_distance, verified_registry_url,
        generic_verification_state, generic_verification_matched, generic_verification_confidence,
        generic_verification_source_url, generic_verification_checked_at";

/// Run inside the transaction that inserts a lawyer's submission: serializes concurrent
/// submissions, enforces the attempt cap, and requeues a rejected lawyer for review.
///
/// The cap counts only attempts since the lawyer's last approved submission, so verifying
/// again (a new key, a long absence) doesn't use up attempts. Used by the signed-manifest
/// ingest; the in-app flow keeps its own inline copy until it is retired.
pub(crate) async fn begin_linked_attempt(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: i32,
) -> Result<(), ApiError> {
    sqlx::query!(
        "SELECT pg_advisory_xact_lock($1, $2)",
        ADVISORY_LOCK_CLASS_AFFIDAVIT_CAP,
        id
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error acquiring advisory lock");
        ApiError::Db(e)
    })?;

    let attempts = attempts_since_approval(&mut **tx, id).await?;

    if attempts >= MAX_AFFIDAVIT_ATTEMPTS {
        return Err(ApiError::ConflictWithCode(
            "You've reached the maximum number of affidavit submissions. Please contact support for manual review.".into(),
            "RESUBMIT_LIMIT_REACHED",
        ));
    }

    // Runtime query: moving this out of its handler changed the text the `.sqlx` cache is keyed on.
    let requeued = sqlx::query(
        "UPDATE lawyer_approval_requests
         SET approval_status = 'pending', reviewed_at = NULL, updated_at = NOW()
         WHERE user_id = $1 AND approval_status = 'rejected'",
    )
    .bind(id)
    .execute(&mut **tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error requeuing lawyer for review");
        ApiError::Db(e)
    })?;

    // Bumped only when the request really was requeued, as before: it resets the inactive-
    // lawyer cleanup clock, which a resubmission against an already-pending request must not.
    if requeued.rows_affected() > 0 {
        sqlx::query!("UPDATE users SET last_login_at = NOW() WHERE id = $1", id)
            .execute(&mut **tx)
            .await
            .map_err(|e| {
                error!(error = ?e, "DB error resetting inactivity clock on requeue");
                ApiError::Db(e)
            })?;
    }
    Ok(())
}

/// Shared by the linked path (runs inside a transaction alongside the cap check and
/// requeue) and the unlinked path (runs directly on the pool, since there is nothing to
/// make atomic with it).
///
/// `selfie_key`/`face_match_distance` are written here rather than only via the later
/// PATCH because the client now creates the submission *after* face verification passes —
/// a submission never exists for an applicant who failed identity, so it can arrive with
/// its selfie already attached. The PATCH remains for re-persisting against an existing
/// linked row.
async fn insert_submission<'e, E>(
    executor: E,
    payload: &CreateAffidavitSubmissionRequest,
    lawyer_id: Option<i32>,
) -> Result<AffidavitScreeningSubmission, sqlx::Error>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    let generic_state = if is_covered_by_dedicated_integration(&payload.country) {
        "not_applicable"
    } else {
        "queued"
    };

    sqlx::query_as::<_, AffidavitScreeningSubmission>(INSERT_SUBMISSION_SQL)
        .bind(lawyer_id)
        .bind(payload.affidavit_key.trim())
        .bind(payload.id_card_key.trim())
        .bind(payload.full_name.trim())
        .bind(payload.country.trim())
        .bind(payload.address.trim())
        .bind(payload.lawyer_registry_website.as_deref().map(str::trim))
        .bind(payload.verified_registry_url.as_deref().map(str::trim))
        .bind(generic_state)
        .bind(payload.selfie_key.as_deref().map(str::trim))
        .bind(payload.face_match_distance)
        .fetch_one(executor)
        .await
}

/// POST /affidavit_screening/submissions
/// Lawyer submits a signed/notarized affidavit scan for AI screening.
///
/// Auth is optional for unlinked signups (where no npub is supplied). If linking to an
/// existing account, the caller must authenticate as that user — npubs are public on
/// Nostr, so a client-supplied one must never drive the attempt cap or the requeue.
///
/// The linked path holds a namespaced advisory transaction lock across the count, the
/// requeue, and the insert, which is what actually enforces the cap under concurrency;
/// the transaction alone only makes them atomic.
///
/// TODO(security): the unlinked path has no cap and no per-caller limit — it is now the
/// only way to reach the insert without a bearer token. Needs a per-IP rate limit in
/// middleware on this route; tracked separately, deliberately not solved in the handler.
pub async fn create_affidavit_submission(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateAffidavitSubmissionRequest>,
) -> Result<HttpResponse, ApiError> {
    crate::components::errors::ensure_web_lawyer_signup()?;
    if payload.affidavit_key.trim().is_empty() {
        return Err(ApiError::BadRequest("affidavit_key is required".into()));
    }
    if payload.id_card_key.trim().is_empty() {
        return Err(ApiError::BadRequest("id_card_key is required".into()));
    }
    if payload.full_name.trim().is_empty() {
        return Err(ApiError::BadRequest("full_name is required".into()));
    }
    if payload.country.trim().is_empty() {
        return Err(ApiError::BadRequest("country is required".into()));
    }
    if payload.address.trim().is_empty() {
        return Err(ApiError::BadRequest("address is required".into()));
    }

    let lawyer_id: Option<i32> = match payload.npub.as_deref().map(str::trim) {
        Some("") | None => None,
        Some(npub) => match sqlx::query_scalar::<_, i32>("SELECT id FROM users WHERE npub = $1")
            .bind(npub)
            .fetch_optional(pool.get_ref())
            .await
            .map_err(|e| {
                error!(error = ?e, "db error looking up user by npub");
                ApiError::Db(e)
            })? {
            Some(id) => Some(id),
            None => {
                return Err(ApiError::BadRequest(
                    "User not found for the provided npub".into(),
                ))
            }
        },
    };

    let authenticated_user_id: Option<i32> = check_auth_bearer(&req).ok().map(|c| c.user_id);

    let submission = match lawyer_id {
        // Linked submission: prove identity before touching the pool, then serialize the
        // cap check / requeue / insert against concurrent submissions for the same lawyer.
        Some(id) => {
            match authenticated_user_id {
                None => {
                    warn!(
                        lawyer_id = id,
                        "Unauthenticated attempt to submit against an existing account"
                    );
                    return Err(ApiError::Unauthorized(
                        "Authentication is required to update an existing account.".into(),
                    ));
                }
                Some(auth_id) if auth_id != id => {
                    warn!(
                        lawyer_id = id,
                        authenticated_as = auth_id,
                        "Cross-account submission attempt blocked"
                    );
                    return Err(ApiError::Forbidden(
                        "You cannot submit an affidavit on behalf of another user.".into(),
                    ));
                }
                _ => {} // Auth checks out
            }

            let mut tx = pool.begin().await.map_err(|e| {
                error!(error = ?e, "failed to start transaction");
                ApiError::Db(e)
            })?;

            sqlx::query!(
                "SELECT pg_advisory_xact_lock($1, $2)",
                ADVISORY_LOCK_CLASS_AFFIDAVIT_CAP,
                id
            )
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                error!(error = ?e, "DB error acquiring advisory lock");
                ApiError::Db(e)
            })?;

            let attempt_record = sqlx::query!(
                r#"SELECT COUNT(*) as "count!" FROM affidavit_screening_submissions WHERE lawyer_id = $1"#,
                id
            )
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| {
                error!(error = ?e, "DB error counting affidavit submissions");
                ApiError::Db(e)
            })?;

            if attempt_record.count >= MAX_AFFIDAVIT_ATTEMPTS {
                return Err(ApiError::ConflictWithCode(
                    "You've reached the maximum number of affidavit submissions. Please contact support for manual review.".into(),
                    "RESUBMIT_LIMIT_REACHED",
                ));
            }

            let requeued = sqlx::query!(
                "UPDATE lawyer_approval_requests
                 SET approval_status = 'pending', reviewed_at = NULL, updated_at = NOW()
                 WHERE user_id = $1 AND approval_status = 'rejected'",
                id
            )
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                error!(error = ?e, "DB error requeuing lawyer for review");
                ApiError::Db(e)
            })?;

            // Bumped only when the request really was requeued, as before: it resets the inactive-
            // lawyer cleanup clock, which a resubmission against an already-pending request must not.
            if requeued.rows_affected() > 0 {
                sqlx::query!("UPDATE users SET last_login_at = NOW() WHERE id = $1", id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| {
                        error!(error = ?e, "DB error resetting inactivity clock on requeue");
                        ApiError::Db(e)
                    })?;
            }

            let submission = insert_submission(&mut *tx, &payload, lawyer_id)
                .await
                .map_err(|e| {
                    error!(error = ?e, "failed to create affidavit submission");
                    ApiError::Db(e)
                })?;

            tx.commit().await.map_err(|e| {
                error!(error = ?e, "failed to commit transaction");
                ApiError::Db(e)
            })?;

            submission
        }

        // True anonymous signup: a single INSERT, nothing to make atomic with it, so no
        // transaction on what is the highest-volume path through this handler.
        None => insert_submission(pool.get_ref(), &payload, None)
            .await
            .map_err(|e| {
                error!(error = ?e, "failed to create affidavit submission");
                ApiError::Db(e)
            })?,
    };

    Ok(HttpResponse::Ok().json(submission))
}

/// GET /affidavit_screening/submissions
/// Lawyer lists their own affidavit submissions, optionally filtered by status.
///
/// Scoped to the bearer token's user id. An `npub` query parameter is ignored: accepting it
/// made this endpoint an existence oracle for arbitrary npubs.
pub async fn list_affidavit_submissions(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListAffidavitQuery>,
) -> Result<HttpResponse, ApiError> {
    let user_id = match check_auth_bearer(&req).ok().map(|c| c.user_id) {
        Some(id) => id,
        None => {
            return Err(ApiError::Unauthorized(
                "Authentication is required to view submissions.".into(),
            ))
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
            face_match_distance, verified_registry_url,
            generic_verification_state, generic_verification_matched, generic_verification_confidence,
            generic_verification_source_url, generic_verification_checked_at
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
///
/// Linked submissions require the owner's bearer token. Unlinked ones have no owner to
/// check against, so they return only `AffidavitStatusView` — the row is read in full but
/// the PII never leaves the process.
///
/// TODO(security): require a single-use capability token minted at creation for the
/// unlinked path, so a sequential id stops being sufficient authorization.
pub async fn get_affidavit_submission(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let submission_id = path.into_inner();

    let submission = sqlx::query_as::<_, AffidavitScreeningSubmission>(
        "SELECT
            id, lawyer_id, affidavit_key, id_card_key,
            full_name, country, address, lawyer_registry_website,
            status, reviewer_notes, created_at, updated_at,
            face_match_distance, verified_registry_url,
            generic_verification_state, generic_verification_matched, generic_verification_confidence,
            generic_verification_source_url, generic_verification_checked_at
        FROM affidavit_screening_submissions
        WHERE id = $1",
    )
    .bind(submission_id)
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| match e {
        sqlx::Error::RowNotFound => ApiError::NotFound("Submission not found".into()),
        _ => {
            error!(error = ?e, "failed to fetch affidavit submission");
            ApiError::Db(e)
        }
    })?;

    match submission.lawyer_id {
        Some(owner_id) => {
            let authenticated_user_id: Option<i32> =
                check_auth_bearer(&req).ok().map(|c| c.user_id);

            match authenticated_user_id {
                None => {
                    warn!(submission_id, owner_id, "Unauthenticated read attempt");
                    return Err(ApiError::Unauthorized(
                        "Authentication is required to view this submission.".into(),
                    ));
                }
                Some(auth_id) if auth_id != owner_id => {
                    warn!(
                        submission_id,
                        owner_id,
                        authenticated = auth_id,
                        "Blocked cross-account read attempt"
                    );
                    return Err(ApiError::Forbidden(
                        "You are not authorized to view this submission.".into(),
                    ));
                }
                _ => {}
            }

            Ok(HttpResponse::Ok().json(submission))
        }
        None => Ok(HttpResponse::Ok().json(AffidavitStatusView {
            id: submission.id,
            status: submission.status,
            created_at: submission.created_at,
            updated_at: submission.updated_at,
        })),
    }
}

/// PATCH /affidavit_screening/submissions/{id}/selfie
/// Updates the selfie key for a submission after face verification succeeds.
///
/// Linked submissions require the owner's bearer token. Unlinked ones are writable only
/// within `SELFIE_WINDOW_MINUTES` of creation: last-write-wins inside the window, so a
/// genuine applicant retrying still succeeds. First-writer-wins was tried and rejected —
/// with sequential ids it let an attacker permanently brick any in-flight signup, which
/// is worse than the overwrite it prevented.
///
/// The window bounds how long the overwrite is possible, not how hard it is; an attacker
/// who creates their own submission knows the neighbouring ids.
///
/// TODO(security): require a single-use capability token minted at creation for the
/// unlinked path. That is the actual fix; the window is a stopgap.
pub async fn update_selfie_key(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
    body: web::Json<SelfieKeyRequest>,
) -> Result<HttpResponse, ApiError> {
    crate::components::errors::ensure_web_lawyer_signup()?;
    let submission_id = path.into_inner();

    // COALESCE fails closed: a NULL `created_at` yields "expired" rather than a decode
    // error on the `!` override.
    let existing = sqlx::query!(
        r#"SELECT
               lawyer_id,
               COALESCE(now() - created_at > make_interval(mins => $2::int), true) as "is_expired!"
           FROM affidavit_screening_submissions
           WHERE id = $1"#,
        submission_id,
        SELFIE_WINDOW_MINUTES
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "DB error fetching submission to patch");
        ApiError::Db(e)
    })?;

    let existing = match existing {
        Some(e) => e,
        None => return Err(ApiError::NotFound("Submission not found".into())),
    };

    match existing.lawyer_id {
        Some(owner_id) => {
            let authenticated_user_id: Option<i32> =
                check_auth_bearer(&req).ok().map(|c| c.user_id);

            match authenticated_user_id {
                None => {
                    warn!(submission_id, owner_id, "Unauthenticated patch attempt");
                    return Err(ApiError::Unauthorized(
                        "Authentication is required to modify this submission.".into(),
                    ));
                }
                Some(auth_id) if auth_id != owner_id => {
                    warn!(
                        submission_id,
                        owner_id,
                        authenticated = auth_id,
                        "Blocked cross-account patch attempt"
                    );
                    return Err(ApiError::Forbidden(
                        "You are not authorized to modify this submission.".into(),
                    ));
                }
                _ => {}
            }
        }
        None => {
            if existing.is_expired {
                warn!(
                    submission_id,
                    window_minutes = SELFIE_WINDOW_MINUTES,
                    "Attempted to update selfie key outside the allowed window"
                );
                return Err(ApiError::ConflictWithCode(
                    "The time window to submit a selfie for this application has expired. Please restart the process.".into(),
                    "SELFIE_WINDOW_EXPIRED",
                ));
            }
        }
    }

    sqlx::query!(
        "UPDATE affidavit_screening_submissions
         SET selfie_key = COALESCE($1, selfie_key),
             face_match_distance = COALESCE($2, face_match_distance)
         WHERE id = $3",
        body.selfie_key,
        body.face_match_distance,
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

#[cfg(test)]
mod insert_tests {
    use super::*;

    #[test]
    fn attempts_left_counts_down_to_zero_and_stays_there() {
        assert_eq!(attempts_left(0), MAX_AFFIDAVIT_ATTEMPTS);
        assert_eq!(attempts_left(MAX_AFFIDAVIT_ATTEMPTS - 1), 1);
        assert_eq!(attempts_left(MAX_AFFIDAVIT_ATTEMPTS), 0);
        // Lawyers submitted before the cap was raised can sit above it.
        assert_eq!(attempts_left(MAX_AFFIDAVIT_ATTEMPTS + 2), 0);
    }

    /// A mismatch between the column list and VALUES is a runtime SQL error that `cargo check`
    /// cannot see, which is how a leftover from the removed AI columns once shipped.
    #[test]
    fn insert_has_a_value_for_every_column() {
        let sql = INSERT_SUBMISSION_SQL;
        let cols = sql.split_once('(').unwrap().1.split_once(')').unwrap().0;
        let vals = sql
            .split_once("VALUES (")
            .unwrap()
            .1
            .split_once(')')
            .unwrap()
            .0;
        let n = |s: &str| s.split(',').filter(|p| !p.trim().is_empty()).count();
        assert_eq!(n(cols), n(vals));
    }
}
