use actix_web::{http::StatusCode, web, HttpResponse};
use chrono::{Datelike, Utc};
use sqlx::{Postgres, QueryBuilder};
use tracing::error;

//use crate::components::authentication::lawyer_auth;
use crate::components::api::probono_codes::ProbonoCodeKey;
use crate::components::errors::ApiError;
use crate::components::services::badge_issuance::has_active_badge;
use crate::components::services::notifications::{
    create_notification, CreateNotificationParams, NotifType,
};
use crate::components::services::probono_code as codes;
use crate::components::services::screening_retention;
use crate::components::structs::auth::Claims;
use crate::components::structs::screening::{
    CreateSubmissionRequest, ListSubmissionsQuery, ScreeningSubmission, UpdateDecisionRequest,
};

fn codes_disabled() -> ApiError {
    ApiError::Coded {
        status: StatusCode::SERVICE_UNAVAILABLE,
        code: "PROBONO_CODES_DISABLED",
        message: "Pro bono code issuing is not configured on this server.".into(),
    }
}

fn is_valid_status(status: &str) -> bool {
    matches!(status, "pending" | "approved" | "rejected")
}

/// Whether `lawyer_id` currently has at least one unreserved, unused pro bono
/// code for the current calendar month/year. Read-only — the authoritative,
/// race-safe claim still happens via `FOR UPDATE SKIP LOCKED` in
/// `update_screening_decision`; this is for callers that only need to know
/// "is it worth trying" (the availability endpoint, and an early-exit there).
async fn pro_bono_code_available(pool: &sqlx::PgPool, lawyer_id: i32) -> Result<bool, sqlx::Error> {
    let now = Utc::now();
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pro_bono_codes
            WHERE lawyer_id = $1 AND valid_month = $2 AND valid_year = $3
              AND reserved_client_id IS NULL AND is_used = FALSE
        )",
    )
    .bind(lawyer_id)
    .bind(now.month() as i32)
    .bind(now.year())
    .fetch_one(pool)
    .await
}

/// Whether `lawyer_id` currently holds an active lawyer badge. `account_badges`
/// is keyed by `npub`, while this endpoint is keyed by `users.id`, hence the join.
async fn lawyer_badge_active_by_id(
    pool: &sqlx::PgPool,
    lawyer_id: i32,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM account_badges ab
            JOIN users u ON u.npub = ab.npub
            WHERE u.id = $1 AND ab.badge_type = 'lawyer' AND ab.revoked_at IS NULL
        )",
    )
    .bind(lawyer_id)
    .fetch_one(pool)
    .await
}

pub async fn check_pro_bono_availability(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i32>,
) -> Result<HttpResponse, ApiError> {
    let lawyer_id = path.into_inner();

    let lawyer_badged = lawyer_badge_active_by_id(pool.get_ref(), lawyer_id)
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to check lawyer badge status");
            ApiError::Db(e)
        })?;

    // An unbadged lawyer can never actually distribute a pro bono code (the
    // approval path in `update_screening_decision` refuses it), so surface
    // `available: false` here too rather than letting the client think a slot
    // exists.
    // A client outside the Philippines gets a code minted at approval, so the lawyer's monthly
    // codes do not limit them.
    let caller_country: Option<String> =
        sqlx::query_scalar("SELECT country FROM users WHERE id = $1")
            .bind(claims.user_id)
            .fetch_optional(pool.get_ref())
            .await
            .map_err(ApiError::Db)?
            .flatten();
    let available = lawyer_badged
        && (!counts_toward_limit(caller_country.as_deref())
            || pro_bono_code_available(pool.get_ref(), lawyer_id)
                .await
                .map_err(|e| {
                    error!(error = ?e, "failed to check pro bono availability");
                    ApiError::Db(e)
                })?);

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "available": available,
        "lawyer_badged": lawyer_badged
    })))
}

/// Every column the queries below return, aliased `s` for the submission.
///
/// One constant rather than an inline list per query: they had already drifted apart once, and
/// a column added to the INSERT's RETURNING but not to the list query is the kind of gap that
/// only shows up as a missing field in the UI. The failure mode is worse than cosmetic — every
/// query decoding into [`ScreeningSubmission`] must return each field by name, or `try_get`
/// fails at *runtime* with a `FromRow` ColumnNotFound. `superadmin_screening::get_screening`
/// 500'd on exactly that before it was deleted.
///
/// `cu.npub` is an inner join, so it can never actually be NULL — the struct field stays
/// `Option` anyway because that costs nothing and keeps the type stable if the join is ever
/// relaxed to a LEFT JOIN for deleted accounts. The pro bono code is deliberately not selected:
/// it is shown in-app via `GET /probono/codes`, never in a decision or list response.
const SUBMISSION_COLUMNS: &str = "
    s.id,
    s.client_id,
    s.lawyer_id,
    s.certificate_key,
    s.status,
    s.reviewer_notes,
    s.created_at,
    s.updated_at,
    s.form_data,
    s.signed_declaration_key,
    s.form_soft_deleted_at,
    s.form_downloaded_at,
    cu.npub AS client_npub,
    s.client_country,
    s.location_check,
    s.reason,
    EXISTS (SELECT 1 FROM pro_bono_codes c
             WHERE c.screening_submission_id = s.id AND c.is_used)
        AS code_used
    ";

/// A key `pro_bono_upload` issued to this user: `pro-bono-uploads/<user_id>/<name>`.
fn is_own_upload_key(key: &str, user_id: i32) -> bool {
    key.strip_prefix(&format!("pro-bono-uploads/{user_id}/"))
        .is_some_and(|name| {
            !name.is_empty()
                && name != "."
                && name != ".."
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        })
}

/// A Certificate of Indigency is a Philippine barangay document, so it is asked only of a client
/// in the Philippines, or of one who has not said where they are.
fn certificate_required(country: Option<&str>) -> bool {
    country.is_none_or(|c| c == "PH")
}

/// The lawyer's yearly 60 is the Supreme Court's Philippine Pro Bono requirement, so a code given to
/// a client outside the Philippines is still given, but not counted toward it.
fn counts_toward_limit(country: Option<&str>) -> bool {
    certificate_required(country)
}

/// Approving a request from outside the Philippines mints its own code rather than taking one of
/// the lawyer's monthly codes, which are all counted. Bind order matches the pool claim's, so the
/// same binds serve both. No parentheses inside VALUES: `insert_arity` in the tests stops at one.
fn insert_uncounted_code_sql() -> &'static str {
    "INSERT INTO pro_bono_codes (lawyer_id, description, valid_month, valid_year, is_used,
        reserved_client_id, screening_submission_id, reserved_at, code_hash, code_kind,
        code_issued_at_unix, counts_toward_limit)
    VALUES ($3, 'Outside the Philippines', $4, $5, FALSE, $1, $2, CURRENT_TIMESTAMP, $6,
        'submission', $7, FALSE)
    RETURNING id"
}

/// The request field still missing, if any: a certificate and its signed declaration where a
/// certificate is required, otherwise a reason when there is no certificate, so the lawyer always
/// has something to weigh.
fn missing_part(
    certificate_required: bool,
    certificate: Option<&str>,
    signed: Option<&str>,
    reason: Option<&str>,
) -> Option<&'static str> {
    let reason_given = reason.is_some_and(|r| !r.trim().is_empty());
    match (certificate, certificate_required) {
        (Some(_), true) if signed.is_none() => Some("signed_declaration_key"),
        (Some(_), _) => None,
        (None, true) => Some("certificate_key"),
        (None, false) if reason_given => None,
        (None, false) => Some("reason"),
    }
}

/// The device's own in/outside-the-Philippines answer, or `not_checked` for anything else.
fn location_check_or_unchecked(value: Option<&str>) -> &'static str {
    match value {
        Some("in_philippines") => "in_philippines",
        Some("outside_philippines") => "outside_philippines",
        _ => "not_checked",
    }
}

fn insert_submission_sql() -> String {
    format!(
        "WITH inserted AS (
            INSERT INTO screening_submissions (
                client_id,
                lawyer_id,
                certificate_key,
                status,
                form_data,
                signed_declaration_key,
                client_country,
                location_check,
                reason
            )
            VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8)
            RETURNING *
        )
        SELECT {SUBMISSION_COLUMNS}
        FROM inserted s
        JOIN users cu ON cu.id = s.client_id",
    )
}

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

    let country: Option<String> = sqlx::query_scalar("SELECT country FROM users WHERE id = $1")
        .bind(claims.user_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to read the client's country");
            ApiError::Db(e)
        })?
        .flatten();
    let certificate_key = payload
        .certificate_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty());
    let reason = payload
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|r| !r.is_empty());
    let signed_key = payload
        .signed_declaration_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty());
    if let Some(field) = missing_part(
        certificate_required(country.as_deref()),
        certificate_key,
        signed_key,
        reason,
    ) {
        return Err(ApiError::BadRequest(format!("{field} is required")));
    }

    let lawyer_exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM users WHERE id = $1 AND role = 'lawyer'",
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

    // Only the uploader's own prefix, for both keys: each is later presigned for the client and
    // the lawyer (`resolve_document_access` trusts the row), so a client must not be able to
    // register someone else's object as their own upload.
    if let Some(key) = certificate_key {
        if !is_own_upload_key(key, claims.user_id) {
            return Err(ApiError::BadRequest(
                "certificate_key is not one of your uploads".into(),
            ));
        }
    }

    if let Some(key) = signed_key {
        if !is_own_upload_key(key, claims.user_id) {
            return Err(ApiError::BadRequest(
                "signed_declaration_key is not one of your uploads".into(),
            ));
        }
    }

    // Client note is accepted for API compatibility but not persisted in this phase.
    let _client_note = payload.note.as_deref();

    // Insert, then re-select through the joins. RETURNING only sees the inserted table's own
    // columns, so it cannot produce `cu.npub` or `pbc.code` — and every query decoding into
    // `ScreeningSubmission` must return each of its fields by name or `try_get` fails at
    // runtime with ColumnNotFound.
    let query = insert_submission_sql();

    // One transaction with the lawyer's notification: a request the lawyer never hears of sat
    // unseen until they happened to open Screening.
    let mut tx = pool.get_ref().begin().await.map_err(ApiError::Db)?;

    let result = sqlx::query_as::<_, ScreeningSubmission>(&query)
        .bind(claims.user_id)
        .bind(payload.lawyer_id)
        .bind(certificate_key)
        // Passed straight through, never deserialised — see CreateSubmissionRequest.
        .bind(payload.form_data.clone())
        .bind(signed_key)
        .bind(country.as_deref())
        .bind(location_check_or_unchecked(
            payload.location_check.as_deref(),
        ))
        .bind(reason)
        .fetch_one(&mut *tx)
        .await;

    let submission = result.map_err(|e| {
        error!(error = ?e, "failed to create screening submission");
        ApiError::Db(e)
    })?;

    let body = serde_json::json!({ "client_npub": claims.sub }).to_string();
    create_notification(
        &mut *tx,
        CreateNotificationParams {
            recipient_user_id: submission.lawyer_id,
            notif_type: NotifType::ProBonoRequested,
            body: Some(&body),
            reference_id: Some(submission.id),
        },
    )
    .await
    .map_err(ApiError::Db)?;
    tx.commit().await.map_err(ApiError::Db)?;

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
    key: web::Data<ProbonoCodeKey>,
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

    let mut counted = true;
    if status == "approved" {
        if key.0.is_none() {
            return Err(codes_disabled());
        }

        if !has_active_badge(pool.get_ref(), &claims.sub)
            .await
            .map_err(ApiError::Db)?
        {
            return Err(ApiError::ConflictWithCode(
                "You need a verification badge before you can approve pro bono requests.".into(),
                "LAWYER_NOT_BADGED",
            ));
        }

        // The country stored on the request, not the account's current one: a client who moves
        // after asking does not change which rule the request was made under.
        let client_country: Option<String> = sqlx::query_scalar(
            "SELECT client_country FROM screening_submissions WHERE id = $1 AND lawyer_id = $2",
        )
        .bind(submission_id)
        .bind(claims.user_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(ApiError::Db)?
        .flatten();
        counted = counts_toward_limit(client_country.as_deref());

        if counted
            && !pro_bono_code_available(pool.get_ref(), claims.user_id)
                .await
                .map_err(ApiError::Db)?
        {
            return Err(ApiError::ConflictWithCode(
                "Generate a pro bono code for this month before approving requests.".into(),
                "NO_PROBONO_CODE_AVAILABLE",
            ));
        }
    }

    let mut tx = pool.get_ref().begin().await.map_err(ApiError::Db)?;

    let updated = sqlx::query_as::<_, (i64, i32, i32)>(
        "UPDATE screening_submissions
        SET
            status = $1,
            reviewer_notes = $2,
            updated_at = NOW(),
            form_soft_deleted_at = NOW()
        WHERE id = $3
          AND lawyer_id = $4
          AND status = 'pending'
        RETURNING
            id,
            client_id,
            lawyer_id",
    )
    .bind(&status)
    .bind(payload.reviewer_notes.as_deref())
    .bind(submission_id)
    .bind(claims.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    let (submission_id, client_id, lawyer_id) = match updated {
        Some(row) => row,
        None => {
            tx.rollback().await.ok();
            return Err(ApiError::NotFound(
                "Submission not found or already reviewed".into(),
            ));
        }
    };

    if status == "approved" {
        let now = Utc::now();
        // The claimed pool row takes a code derived from this submission, replacing whatever
        // it held; it was already unredeemable by anyone but this client once reserved. Only
        // the hash and the HMAC inputs are stored.
        let approved_at = now.timestamp();
        let Some(code_key) = key.0.as_ref() else {
            tx.rollback().await.ok();
            return Err(codes_disabled());
        };
        let code = codes::derive_code(
            code_key,
            &codes::submission_input(submission_id, client_id, lawyer_id, approved_at),
        );
        let claim_sql = if counted {
            "UPDATE pro_bono_codes
            SET reserved_client_id = $1, screening_submission_id = $2, reserved_at = NOW(),
                code = NULL, code_hash = $6, code_kind = 'submission',
                code_issued_at_unix = $7, code_nonce = NULL
            WHERE id = (
                SELECT id
                FROM pro_bono_codes
                WHERE lawyer_id = $3 AND valid_month = $4 AND valid_year = $5
                AND reserved_client_id IS NULL AND is_used = FALSE
                ORDER BY created_at ASC
                LIMIT 1
                FOR UPDATE SKIP LOCKED
            )
            RETURNING id"
        } else {
            insert_uncounted_code_sql()
        };
        let claimed = sqlx::query_scalar::<_, i32>(claim_sql)
            .bind(client_id)
            .bind(submission_id)
            .bind(lawyer_id)
            .bind(now.month() as i32)
            .bind(now.year())
            .bind(codes::hash_input(&code))
            .bind(approved_at)
            .fetch_optional(&mut *tx)
            .await
            .map_err(ApiError::Db)?;

        if claimed.is_none() {
            tx.rollback().await.ok();
            return Err(ApiError::ConflictWithCode(
                "Generate a pro bono code for this month before approving requests.".into(),
                "NO_PROBONO_CODE_AVAILABLE",
            ));
        }
    }

    let submission = sqlx::query_as::<_, ScreeningSubmission>(&format!(
        "SELECT {SUBMISSION_COLUMNS}
        FROM screening_submissions s
        JOIN users cu ON cu.id = s.client_id
        WHERE s.id = $1"
    ))
    .bind(submission_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    // Structured body so the frontend can resolve the lawyer's display name from their
    // npub (via the existing Nostr metadata fetch) instead of storing a name snapshot
    // that could go stale. `claims.sub` is the deciding lawyer's own npub -- no extra
    // query needed since they're the caller (non-lawyers are rejected at the top).
    if status == "approved" {
        // The code is not in the body: the client reads it in-app after login.
        // `lawyer_id` rides along purely so the client's tap can open /book/{id} for this
        // lawyer -- that route keys off the numeric id, and resolving one from the npub
        // client-side would mean an extra lookup on every tap. The npub stays for the
        // display-name fetch above.
        let body = serde_json::json!({
            "lawyer_npub": claims.sub,
            "lawyer_id": lawyer_id,
        })
        .to_string();
        create_notification(
            &mut *tx,
            CreateNotificationParams {
                recipient_user_id: client_id,
                notif_type: NotifType::ProBonoApproved,
                body: Some(&body),
                reference_id: Some(submission_id),
            },
        )
        .await
        .map_err(ApiError::Db)?;
    } else {
        // A rejection's only explanation to the client is the reviewer's own note, so the
        // note IS the body. It's optional end-to-end -- LawyerScreeningQueuePage's decide()
        // posts `reviewerNotes.trim() || undefined` -- so a blank note arrives as NULL and
        // the frontend renders generic copy instead of an empty quote block.
        let body = serde_json::json!({
            "lawyer_npub": claims.sub,
            "reason": payload
                .reviewer_notes
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty()),
        })
        .to_string();
        create_notification(
            &mut *tx,
            CreateNotificationParams {
                recipient_user_id: client_id,
                notif_type: NotifType::ProBonoRejected,
                body: Some(&body),
                reference_id: Some(submission_id),
            },
        )
        .await
        .map_err(ApiError::Db)?;
    }

    tx.commit().await.map_err(ApiError::Db)?;

    Ok(HttpResponse::Ok().json(submission))
}

/// Stamps `form_downloaded_at` the first time a lawyer saves an approved form's files.
/// `COALESCE` keeps whichever timestamp was set first, so re-downloading a saved form never
/// resets its countdown. Scoped to the lawyer's own approved rows, same as the decision route.
pub async fn mark_form_downloaded(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    if claims.role != "lawyer" {
        return Err(ApiError::Forbidden(
            "Only lawyers can mark a form downloaded".into(),
        ));
    }

    let submission_id = path.into_inner();

    let updated = sqlx::query_scalar::<_, i64>(
        "UPDATE screening_submissions
        SET form_downloaded_at = COALESCE(form_downloaded_at, NOW())
        WHERE id = $1 AND lawyer_id = $2 AND status = 'approved'
        RETURNING id",
    )
    .bind(submission_id)
    .bind(claims.user_id)
    .fetch_optional(pool.get_ref())
    .await
    .map_err(ApiError::Db)?;

    if updated.is_none() {
        return Err(ApiError::NotFound(
            "Submission not found, not yours, or not approved".into(),
        ));
    }

    Ok(HttpResponse::Ok().finish())
}

/// The retention window and whether the sweep that enforces it is actually running here, so the
/// frontend countdown stops guessing at a hardcoded 7 days and stops promising a deletion that,
/// on a deployment without `SCREENING_RETENTION_ENABLED`, never happens.
pub async fn get_retention_policy(_claims: Claims) -> Result<HttpResponse, ApiError> {
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "enabled": screening_retention::retention_enabled(),
        "retention_days": screening_retention::retention_secs() / 86_400,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// (column count, VALUES expression count) of the first INSERT in `sql`. A mismatch is a
    /// runtime SQL error that `cargo check` cannot see, which is how this once shipped.
    fn insert_arity(sql: &str) -> (usize, usize) {
        let cols = sql.split_once('(').unwrap().1.split_once(')').unwrap().0;
        let vals = sql
            .split_once("VALUES (")
            .unwrap()
            .1
            .split_once(')')
            .unwrap()
            .0;
        let n = |s: &str| s.split(',').filter(|p| !p.trim().is_empty()).count();
        (n(cols), n(vals))
    }

    #[test]
    fn only_a_certificate_request_counts_toward_the_lawyers_60() {
        assert!(counts_toward_limit(Some("PH")));
        assert!(counts_toward_limit(None));
        assert!(!counts_toward_limit(Some("JP")));
    }

    #[test]
    fn uncounted_code_insert_has_a_value_for_every_column() {
        let sql = insert_uncounted_code_sql();
        let (cols, vals) = insert_arity(sql.split_once("INSERT INTO pro_bono_codes").unwrap().1);
        assert_eq!(cols, vals);
    }

    #[test]
    fn insert_has_a_value_for_every_column() {
        let sql = insert_submission_sql();
        let inner = sql
            .split_once("INSERT INTO screening_submissions")
            .unwrap()
            .1;
        let (cols, vals) = insert_arity(inner);
        assert_eq!(cols, vals);
    }

    #[test]
    fn the_certificate_key_gets_the_same_ownership_rule() {
        // Both client-written keys are presigned for the client and lawyer later, so they must
        // be held to one rule; a gap on either is the other's bypass.
        assert!(is_own_upload_key(
            "pro-bono-uploads/49/happy-path-test.pdf",
            49
        ));
        assert!(!is_own_upload_key("cert-uploads/test.pdf", 49));
        assert!(!is_own_upload_key("pro-bono-uploads/50/not-mine.jpg", 49));
    }

    // A Certificate of Indigency is a Philippine barangay document: outside the Philippines a
    // client could never ask for Pro Bono. Unset still requires it, so nobody skips it by
    // simply not choosing a country.
    #[test]
    fn a_certificate_is_required_only_in_the_philippines_or_without_a_country() {
        assert!(certificate_required(Some("PH")));
        assert!(certificate_required(None));
        assert!(!certificate_required(Some("JP")));
        assert!(!certificate_required(Some("US")));
    }

    #[test]
    fn a_request_without_a_certificate_needs_a_reason() {
        assert_eq!(
            missing_part(true, None, None, Some("cannot afford a lawyer")),
            Some("certificate_key")
        );
        assert_eq!(missing_part(true, Some("k"), Some("s"), None), None);
        assert_eq!(
            missing_part(false, None, None, Some("cannot afford a lawyer")),
            None
        );
        assert_eq!(missing_part(false, None, None, None), Some("reason"));
        assert_eq!(missing_part(false, None, None, Some("   ")), Some("reason"));
        // A certificate given anyway (a Filipino abroad, say) stands in for the reason.
        assert_eq!(missing_part(false, Some("k"), None, None), None);
    }

    #[test]
    fn a_philippine_request_needs_a_signed_copy() {
        assert_eq!(
            missing_part(true, Some("k"), None, None),
            Some("signed_declaration_key")
        );
        assert_eq!(missing_part(true, Some("k"), Some("s"), None), None);
        // Outside the Philippines a certificate is optional, and so is its signed copy.
        assert_eq!(missing_part(false, Some("k"), None, None), None);
    }

    #[test]
    fn the_location_check_is_one_of_three_words() {
        assert_eq!(
            location_check_or_unchecked(Some("in_philippines")),
            "in_philippines"
        );
        assert_eq!(
            location_check_or_unchecked(Some("outside_philippines")),
            "outside_philippines"
        );
        for other in [None, Some(""), Some("Manila"), Some("14.6,121.0")] {
            assert_eq!(
                location_check_or_unchecked(other),
                "not_checked",
                "{other:?}"
            );
        }
    }

    #[test]
    fn signed_key_must_sit_under_the_callers_own_prefix() {
        assert!(is_own_upload_key("pro-bono-uploads/12/abc.jpg", 12));
        for bad in [
            "pro-bono-uploads/13/abc.jpg",
            "pro-bono-uploads/12/",
            "pro-bono-uploads/12/../13/abc.jpg",
            "pro-bono-uploads/12/..",
            "pro-bono-uploads/12/a/b.jpg",
            "https://evil.example/x.jpg",
            "identity/12/abc.jpg",
        ] {
            assert!(!is_own_upload_key(bad, 12), "{bad:?}");
        }
    }
}
