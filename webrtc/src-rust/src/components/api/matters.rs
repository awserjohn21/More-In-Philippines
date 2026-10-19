//! Lists the lawyer's open matters, which fill the Clients tab and the "Refer a matter" choice.
//!
//! This runs when a lawyer opens the Clients tab or the Counsel tab. It goes wrong as: "No matters
//! yet" for a lawyer who has clients, no matter offered to refer, or a 403 because the account is
//! not an approved lawyer.
//!
//! Matters: the case entity that ties a client to the lawyer handling their work.
//!
//! Documents, referrals and pro-bono requests all hang off a matter instead of each re-deriving
//! the client/lawyer relationship their own way. This used to be worked out in the browser: the
//! Clients tab grouped `/db_api/lawyer_bookings` by `client_id`. Now the database says it.
//!
//! Matters are opened by the system, not by a form: a booking that becomes `booked` joins the
//! client's open matter with that lawyer or opens one (trigger `trg_booking_attach_matter`,
//! migration 076), and approving a pro-bono request opens one (`approve_request`).

use actix_web::{web, HttpResponse};
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;
use crate::components::structs::matters::{ListMattersQuery, Matter};

/// Mirrors `matters_status_check` in db/migrations/archive/076_matters_and_case_entity.sql. A closed list
/// for the same reason referrals.rs gives: the value is filtered in the UI, so a typo would return
/// an empty list that looks like "no matters" instead of an error.
const ALLOWED_STATUSES: &[&str] = &["open", "closed"];

/// Returns this lawyer's matters with consultation counts and dates. The list is empty, not an
/// error, when the lawyer has none; a 403 means the account is not an approved lawyer.
///
/// GET /api/matters -- the matters the caller is handling now, newest first.
///
/// Scoped by the JWT, never by a request parameter, so no caller can list another lawyer's
/// caseload. Approved-lawyer gated at the route (see `require_approved_lawyer_role`).
pub async fn list_matters(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<ListMattersQuery>,
) -> Result<HttpResponse, ApiError> {
    if let Some(status) = &query.status {
        if !ALLOWED_STATUSES.contains(&status.as_str()) {
            return Err(ApiError::BadRequest("Invalid status filter".into()));
        }
    }

    // The statistics are aggregated per matter in one pass (LATERAL), over this lawyer's own
    // booked slots only -- see `Matter::consultations` for why "this lawyer's own". These are
    // the numbers the Clients tab used to work out in the browser from the full booking list.
    let matters = sqlx::query_as!(
        Matter,
        r#"SELECT m.id, m.client_id, cu.npub AS "client_npub?", m.lawyer_id, m.title,
                  m.description, m.status, m.created_at, m.updated_at, m.closed_at,
                  COALESCE(s.consultations, 0) AS "consultations!",
                  s.last_consultation AS "last_consultation?",
                  s.next_consultation AS "next_consultation?",
                  COALESCE(s.awaiting_confirmation, 0) AS "awaiting_confirmation!"
             FROM matters m
             LEFT JOIN users cu ON cu.id = m.client_id
             LEFT JOIN LATERAL (
                   SELECT COUNT(*) AS consultations,
                          MAX(ls.end_time)   FILTER (WHERE ls.end_time <= NOW()) AS last_consultation,
                          MIN(ls.start_time) FILTER (WHERE ls.start_time > NOW()) AS next_consultation,
                          COUNT(*) FILTER (WHERE ls.attorney_confirmed = false) AS awaiting_confirmation
                     FROM lawyer_time_slots ls
                    WHERE ls.matter_id = m.id
                      AND ls.lawyer_id = m.lawyer_id
                      AND ls.status = 'booked'
                  ) s ON true
            WHERE m.lawyer_id = $1
              AND ($2::text IS NULL OR m.status = $2)
            ORDER BY m.created_at DESC, m.id DESC"#,
        claims.user_id,
        query.status.as_deref()
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to list matters");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(matters))
}
