//! Lawyer-to-lawyer matter referrals, backing the Counsel tab's "Refer a matter".
//!
//! Shaped after `api/screening.rs`, which solves the same problem: one party creates a row
//! naming a counterparty, and the counterparty lists what is addressed to them and answers it.
//! The reuse is deliberate down to the CTE and the ownership-in-the-WHERE trick.
//!
//! The referred "matter" is a `lawyer_time_slots` booking, because that is the only row that
//! already ties a lawyer to a specific client at a specific time — no case-file entity exists.
//!
//! **Accepting records agreement only. It claims no time on the recipient's calendar.** Two
//! reasons, and they are worth knowing before anyone "improves" this:
//!
//! 1. The client paid the *referring* lawyer for that slot. Moving the engagement without
//!    moving the money would have the receiving lawyer work unpaid, and no fee-split mechanism
//!    exists in the schema. That is a product decision, not a coding one.
//! 2. Because nothing is claimed, a slot conflict cannot arise here at all. After an accept the
//!    client books the receiving lawyer through the normal flow, which offers only their free
//!    time — so `reserve_slot`'s existing partial unique index stays the single place that
//!    arbitrates who holds a slot.

use actix_web::{web, HttpResponse};
use chrono::Utc;
use sqlx::{Postgres, QueryBuilder};
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;
use crate::components::structs::referrals::{
    CreateReferralRequest, ListReferralsQuery, Referral, RespondReferralRequest,
};

/// Mirrors `referrals_status_check` in db/migrations/064_counsel_referrals.sql. A closed list
/// rather than free text for the reason session_events.rs gives: the value is filtered in the
/// UI, so a typo would create a row nothing ever displays.
const ALLOWED_STATUSES: &[&str] = &["pending", "accepted", "declined"];

/// The two a recipient may set. `pending` is the insert default and cannot be set by hand.
const ALLOWED_RESPONSES: &[&str] = &["accepted", "declined"];

/// One column list shared by every query, for the reason screening.rs states: three separate
/// lists had already drifted apart once, and `FromRow` fails at *runtime* with `ColumnNotFound`
/// when a query omits a field, so drift is not something the compiler catches.
const REFERRAL_COLUMNS: &str = "
    r.id,
    r.referring_lawyer_id,
    r.referred_to_lawyer_id,
    r.booking_id,
    r.note,
    r.status,
    r.created_at,
    r.responded_at,
    rl.npub AS referring_lawyer_npub,
    tl.npub AS referred_to_lawyer_npub,
    cu.npub AS client_npub,
    b.start_time AS booking_start_time,
    b.end_time AS booking_end_time
    ";

/// The joins every read needs. `cu` is a LEFT JOIN because `lawyer_time_slots.client_id` is
/// nullable — an `unavailable` block has no client. Creation rejects those, so a referral always
/// has one in practice, but a LEFT JOIN means a future exception cannot silently drop rows.
const REFERRAL_JOINS: &str = "
    JOIN users rl ON rl.id = r.referring_lawyer_id
    JOIN users tl ON tl.id = r.referred_to_lawyer_id
    JOIN lawyer_time_slots b ON b.id = r.booking_id
    LEFT JOIN users cu ON cu.id = b.client_id
    ";

pub async fn create_referral(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    payload: web::Json<CreateReferralRequest>,
) -> Result<HttpResponse, ApiError> {
    if payload.referred_to_lawyer_id == claims.user_id {
        return Err(ApiError::BadRequest(
            "You cannot refer a matter to yourself".into(),
        ));
    }

    // The booking must be the caller's own and must have a client. Both conditions are in the
    // SQL rather than in Rust, so a caller cannot refer someone else's matter by guessing an id,
    // and an `unavailable` block — which has no client and is not a matter — is refused.
    let owns_booking = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM lawyer_time_slots
         WHERE id = $1 AND lawyer_id = $2 AND client_id IS NOT NULL AND status = 'booked'",
    )
    .bind(payload.booking_id)
    .bind(i64::from(claims.user_id))
    .fetch_one(pool.get_ref())
    .await
    .map(|count| count > 0)
    .map_err(|e| {
        error!(error = ?e, "failed to verify referred booking");
        ApiError::Db(e)
    })?;

    if !owns_booking {
        // One message for "does not exist", "not yours" and "has no client": telling them apart
        // would let a caller probe which booking ids exist.
        return Err(ApiError::BadRequest(
            "That booking is not one of your matters".into(),
        ));
    }

    // `approval_status = 'approved'` matches what GET /db_api/lawyers exposes, so the directory
    // a referral is made from and the check here cannot disagree about who is referable.
    let recipient_ok = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM users
         WHERE id = $1 AND is_lawyer = true AND approval_status = 'approved'
           AND deactivated_at IS NULL",
    )
    .bind(payload.referred_to_lawyer_id)
    .fetch_one(pool.get_ref())
    .await
    .map(|count| count > 0)
    .map_err(|e| {
        error!(error = ?e, "failed to verify referral recipient");
        ApiError::Db(e)
    })?;

    if !recipient_ok {
        return Err(ApiError::BadRequest(
            "That colleague is not an approved lawyer".into(),
        ));
    }

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty());

    // Insert then re-select through the joins: RETURNING sees only `referrals`' own columns, so
    // it cannot produce the npubs or booking times that `Referral` requires.
    let query = format!(
        "WITH inserted AS (
            INSERT INTO referrals (referring_lawyer_id, referred_to_lawyer_id, booking_id, note, status)
            VALUES ($1, $2, $3, $4, 'pending')
            RETURNING *
        )
        SELECT {REFERRAL_COLUMNS}
        FROM inserted r
        {REFERRAL_JOINS}",
    );

    let result = sqlx::query_as::<_, Referral>(&query)
        .bind(claims.user_id)
        .bind(payload.referred_to_lawyer_id)
        .bind(payload.booking_id)
        .bind(note)
        .fetch_one(pool.get_ref())
        .await;

    let referral = match result {
        Ok(row) => row,
        // uq_referral_booking_recipient. A 409 rather than a 400: the request was well-formed
        // and it is the existing state that refuses it, which also lets the UI say "already
        // referred" instead of implying the input was wrong.
        Err(sqlx::Error::Database(db_err))
            if db_err.constraint() == Some("uq_referral_booking_recipient") =>
        {
            return Err(ApiError::ConflictWithCode(
                "You have already referred this matter to that colleague".into(),
                "REFERRAL_ALREADY_SENT",
            ));
        }
        Err(e) => {
            error!(error = ?e, "failed to create referral");
            return Err(ApiError::Db(e));
        }
    };

    Ok(HttpResponse::Ok().json(referral))
}

pub async fn list_referrals(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListReferralsQuery>,
) -> Result<HttpResponse, ApiError> {
    let role = query.role.trim().to_lowercase();
    if role != "sent" && role != "received" {
        return Err(ApiError::BadRequest(
            "role must be either 'sent' or 'received'".into(),
        ));
    }

    if let Some(status) = &query.status {
        if !ALLOWED_STATUSES.contains(&status.as_str()) {
            return Err(ApiError::BadRequest("Invalid status filter".into()));
        }
    }

    let mut qb = QueryBuilder::<Postgres>::new(format!(
        "SELECT {REFERRAL_COLUMNS} FROM referrals r {REFERRAL_JOINS} WHERE ",
    ));

    // Scoped to the caller either way, so no request can return a referral the caller is not a
    // party to.
    if role == "sent" {
        qb.push("r.referring_lawyer_id = ")
            .push_bind(claims.user_id);
    } else {
        qb.push("r.referred_to_lawyer_id = ")
            .push_bind(claims.user_id);
    }

    if let Some(status) = &query.status {
        qb.push(" AND r.status = ").push_bind(status);
    }

    qb.push(" ORDER BY r.created_at DESC");

    let referrals = qb
        .build_query_as::<Referral>()
        .fetch_all(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to list referrals");
            ApiError::Db(e)
        })?;

    Ok(HttpResponse::Ok().json(referrals))
}

pub async fn respond_to_referral(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
    payload: web::Json<RespondReferralRequest>,
) -> Result<HttpResponse, ApiError> {
    let referral_id = path.into_inner();
    let status = payload.status.trim().to_lowercase();

    if !ALLOWED_RESPONSES.contains(&status.as_str()) {
        return Err(ApiError::BadRequest(
            "status must be either 'accepted' or 'declined'".into(),
        ));
    }

    // Ownership and state live in the WHERE, not in Rust: only the recipient can answer, and
    // only while it is still pending, so a second answer cannot overwrite the first.
    let query = format!(
        "WITH updated AS (
            UPDATE referrals
            SET status = $1, responded_at = $2
            WHERE id = $3 AND referred_to_lawyer_id = $4 AND status = 'pending'
            RETURNING *
        )
        SELECT {REFERRAL_COLUMNS}
        FROM updated r
        {REFERRAL_JOINS}",
    );

    let updated = sqlx::query_as::<_, Referral>(&query)
        .bind(&status)
        .bind(Utc::now())
        .bind(referral_id)
        .bind(claims.user_id)
        .fetch_optional(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to respond to referral");
            ApiError::Db(e)
        })?;

    // One 404 for "no such referral", "not addressed to you" and "already answered" — the same
    // collapse screening.rs makes, and for the same reason: distinguishing them would leak which
    // referral ids exist.
    updated
        .map(|referral| HttpResponse::Ok().json(referral))
        .ok_or_else(|| ApiError::NotFound("Referral not found or already answered".into()))
}
