//! Sends, lists and answers referrals of a matter from one lawyer to a colleague.
//!
//! This runs when a lawyer presses "Refer a matter", opens the Counsel tab, or presses Accept or
//! Decline on a referral. It goes wrong as: "You cannot refer a matter to yourself", a referral that
//! reports it was already sent, "Referral not found or already answered" on Accept or Decline, "This
//! matter is no longer with the lawyer who referred it", or an accepted referral whose matter does
//! not appear in the accepting lawyer's Clients tab.
//!
//! Lawyer-to-lawyer matter referrals, backing the Counsel tab's "Refer a matter".
//!
//! Shaped after `api/screening.rs`, which solves the same problem: one party creates a row
//! naming a counterparty, and the counterparty lists what is addressed to them and answers it.
//! The reuse is deliberate down to the CTE and the ownership-in-the-WHERE trick.
//!
//! The referred matter is a row in `matters` -- the case entity that ties a client to the lawyer
//! handling their work. (It used to be a `lawyer_time_slots` booking, used as a stand-in because
//! no case entity existed.)
//!
//! **Accepting hands the matter over.** The referral is marked accepted and `matters.lawyer_id`
//! moves to the recipient, in one transaction. `referrals` keeps the handover history, so the
//! current owner is never ambiguous and the chain of custody is not lost. Documents follow the
//! matter automatically: they are owned through `matters.lawyer_id`.
//!
//! **It still claims no time on the recipient's calendar, and it moves no money.** This is worth
//! knowing before anyone "improves" it. The client paid the *referring* lawyer for their
//! consultation slot; no fee-split mechanism exists in the schema, and the booking itself stays
//! with the referring lawyer as history. Handing over the case therefore does not hand over what
//! the client paid -- whether and how that is settled between the two lawyers is a product
//! decision this code deliberately does not make. (Earlier versions of this module declined to
//! move anything on accept, for exactly that reason; the schema design now specifies that accept
//! moves the matter.) Because no time is claimed, a slot conflict cannot arise here, and
//! `reserve_slot`'s partial unique index stays the single place that arbitrates who holds a slot.

use actix_web::{web, HttpResponse};
use chrono::Utc;
use sqlx::{Postgres, QueryBuilder, Row};
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::services::notifications::{
    create_notification, CreateNotificationParams, NotifType,
};
use crate::components::structs::auth::Claims;
use crate::components::structs::referrals::{
    CreateReferralRequest, ListReferralsQuery, Referral, RespondReferralRequest,
};

/// Mirrors `referrals_status_check` in db/migrations/archive/064_counsel_referrals.sql. A closed list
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
    r.matter_id,
    r.note,
    r.status,
    r.created_at,
    r.responded_at,
    rl.npub AS referring_lawyer_npub,
    tl.npub AS referred_to_lawyer_npub,
    cu.npub AS client_npub,
    m.title AS matter_title
    ";

/// The joins every read needs. `m` and `cu` are LEFT JOINs because `referrals.matter_id` is
/// nullable until the contract migration -- a referral written by an image older than migration
/// 076 has none -- and a LEFT JOIN means such a row shows up without its matter instead of being
/// silently dropped from the list.
const REFERRAL_JOINS: &str = "
    JOIN users rl ON rl.id = r.referring_lawyer_id
    JOIN users tl ON tl.id = r.referred_to_lawyer_id
    LEFT JOIN matters m ON m.id = r.matter_id
    LEFT JOIN users cu ON cu.id = m.client_id
    ";

/// Sends a referral of one of the caller's own open matters to a colleague. Fails if the colleague
/// is the caller or cannot take referrals, the matter is not the caller's or not open, or the same
/// referral is already pending.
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

    // The matter must be the caller's own and still open. Both conditions are in the SQL rather
    // than in Rust, so a caller cannot refer someone else's matter by guessing an id, and a matter
    // already closed -- or already handed to somebody else -- is refused.
    let owns_matter = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM matters
         WHERE id = $1 AND lawyer_id = $2 AND status = 'open'",
    )
    .bind(payload.matter_id)
    .bind(claims.user_id)
    .fetch_one(pool.get_ref())
    .await
    .map(|count| count > 0)
    .map_err(|e| {
        error!(error = ?e, "failed to verify referred matter");
        ApiError::Db(e)
    })?;

    if !owns_matter {
        // One message for "does not exist", "not yours" and "not open": telling them apart would
        // let a caller probe which matter ids exist.
        return Err(ApiError::BadRequest(
            "That matter is not one of your open matters".into(),
        ));
    }

    // `approval_status = 'approved'` matches what GET /db_api/lawyers exposes, so the directory
    // a referral is made from and the check here cannot disagree about who is referable.
    let recipient_ok = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(1)::bigint FROM users u
         JOIN lawyer_approval_requests lar ON lar.user_id = u.id
         WHERE u.id = $1 AND u.role = 'lawyer' AND lar.approval_status = 'approved'
           AND u.deactivated_at IS NULL",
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
    // it cannot produce the npubs or matter title that `Referral` requires.
    let query = format!(
        "WITH inserted AS (
            INSERT INTO referrals (referring_lawyer_id, referred_to_lawyer_id, matter_id, note, status)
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
        .bind(payload.matter_id)
        .bind(note)
        .fetch_one(pool.get_ref())
        .await;

    let referral = match result {
        Ok(row) => row,
        // uq_referral_matter_recipient. A 409 rather than a 400: the request was well-formed
        // and it is the existing state that refuses it, which also lets the UI say "already
        // referred" instead of implying the input was wrong.
        Err(sqlx::Error::Database(db_err))
            if db_err.constraint() == Some("uq_referral_matter_recipient") =>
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

/// Lists referrals the caller sent or received, chosen by the role filter. An unknown filter is
/// rejected as invalid.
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

/// Accepts or declines a referral addressed to the caller. Accepting moves the matter to the caller;
/// it fails if the referral is not theirs, was already answered, or the matter has moved on.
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

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "failed to start transaction to answer a referral");
        ApiError::Db(e)
    })?;

    // Ownership and state live in the WHERE, not in Rust: only the recipient can answer, and
    // only while it is still pending, so a second answer cannot overwrite the first.
    let answered = sqlx::query(
        "UPDATE referrals
            SET status = $1, responded_at = $2
          WHERE id = $3 AND referred_to_lawyer_id = $4 AND status = 'pending'
          RETURNING matter_id, referring_lawyer_id",
    )
    .bind(&status)
    .bind(Utc::now())
    .bind(referral_id)
    .bind(claims.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to respond to referral");
        ApiError::Db(e)
    })?;

    // One 404 for "no such referral", "not addressed to you" and "already answered" — the same
    // collapse screening.rs makes, and for the same reason: distinguishing them would leak which
    // referral ids exist.
    let Some(answered) = answered else {
        return Err(ApiError::NotFound(
            "Referral not found or already answered".into(),
        ));
    };

    let referring_lawyer_id: i32 = answered.get("referring_lawyer_id");

    if status == "accepted" {
        let matter_id: Option<i64> = answered.get("matter_id");

        // Hand the matter over. The WHERE is what keeps this honest: it only moves a matter that
        // is still open and still with the lawyer who made the referral. If that lawyer already
        // referred it on and somebody else accepted first, this matches nothing and the accept is
        // refused rather than quietly stealing a matter from its current owner.
        if let Some(matter_id) = matter_id {
            let moved = sqlx::query(
                "UPDATE matters SET lawyer_id = $1, updated_at = NOW()
                  WHERE id = $2 AND lawyer_id = $3 AND status = 'open'",
            )
            .bind(claims.user_id)
            .bind(matter_id)
            .bind(referring_lawyer_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                error!(error = ?e, matter_id, "failed to hand over matter");
                ApiError::Db(e)
            })?;

            if moved.rows_affected() == 0 {
                // Dropping `tx` rolls the referral answer back with it.
                return Err(ApiError::ConflictWithCode(
                    "This matter is no longer with the lawyer who referred it".into(),
                    "MATTER_NOT_AVAILABLE",
                ));
            }
        }
    }

    // Inside the transaction, like every notification: a refused accept rolls back without
    // telling the referring lawyer anything happened.
    let body = serde_json::json!({ "referred_lawyer_npub": claims.sub }).to_string();
    create_notification(
        &mut *tx,
        CreateNotificationParams {
            recipient_user_id: referring_lawyer_id,
            notif_type: if status == "accepted" {
                NotifType::ReferralAccepted
            } else {
                NotifType::ReferralDeclined
            },
            body: Some(&body),
            reference_id: Some(referral_id),
        },
    )
    .await
    .map_err(ApiError::Db)?;

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "failed to commit referral answer");
        ApiError::Db(e)
    })?;

    let query =
        format!("SELECT {REFERRAL_COLUMNS} FROM referrals r {REFERRAL_JOINS} WHERE r.id = $1",);
    let referral = sqlx::query_as::<_, Referral>(&query)
        .bind(referral_id)
        .fetch_one(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to reload answered referral");
            ApiError::Db(e)
        })?;

    Ok(HttpResponse::Ok().json(referral))
}
