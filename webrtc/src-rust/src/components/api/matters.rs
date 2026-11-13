//! Lists the lawyer's open matters, which fill the Clients tab and the "Refer a matter" choice.
//!
//! This runs when a lawyer opens the Clients tab or the Counsel tab. It goes wrong as: "No matters
//! yet" for a lawyer who has clients, "Could not load your clients." when the page request fails,
//! the Clients tab's page buttons or To verify / Booked filters showing the wrong clients, no
//! matter offered to refer, "Open file" on a booking landing on the wrong client, or a 403 because
//! the account is not an approved lawyer.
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
use crate::components::structs::matters::{ListMattersQuery, Matter, MatterCounts, MatterPage};

/// Mirrors `matters_status_check` in db/migrations/archive/076_matters_and_case_entity.sql. A closed list
/// for the same reason referrals.rs gives: the value is filtered in the UI, so a typo would return
/// an empty list that looks like "no matters" instead of an error.
const ALLOWED_STATUSES: &[&str] = &["open", "closed"];

/// The Clients tab's filters. Closed for the same reason as the statuses above.
const ALLOWED_FILTERS: &[&str] = &["all", "verify", "booked"];

const MATTER_PAGE_DEFAULT: i64 = 10;
const MATTER_PAGE_MAX: i64 = 50;
/// Far past any real caseload; stops a crafted offset making Postgres walk the whole table.
const MATTER_PAGE_OFFSET_MAX: i64 = 100_000;

#[derive(Debug, PartialEq)]
struct MatterPageParams {
    limit: i64,
    offset: i64,
    filter: String,
}

/// `None` unless a paging option is present: Counsel's "Refer a matter" choice never sends one
/// and keeps getting the whole array it expects.
fn parse_matter_page(query: &ListMattersQuery) -> Result<Option<MatterPageParams>, ApiError> {
    if query.limit.is_none() && query.offset.is_none() && query.filter.is_none() {
        return Ok(None);
    }
    let filter = query.filter.as_deref().map(str::trim).unwrap_or("all");
    if !ALLOWED_FILTERS.contains(&filter) {
        return Err(ApiError::BadRequest("Invalid filter".into()));
    }
    let number = |v: &Option<String>| v.as_deref().and_then(|s| s.trim().parse::<i64>().ok());
    Ok(Some(MatterPageParams {
        limit: number(&query.limit)
            .unwrap_or(MATTER_PAGE_DEFAULT)
            .clamp(1, MATTER_PAGE_MAX),
        offset: number(&query.offset)
            .unwrap_or(0)
            .clamp(0, MATTER_PAGE_OFFSET_MAX),
        filter: filter.to_string(),
    }))
}

/// Returns this lawyer's matters with consultation counts and dates. The list is empty, not an
/// error, when the lawyer has none; a 403 means the account is not an approved lawyer.
///
/// GET /api/matters -- the matters the caller is handling now, newest first.
///
/// With `id` it answers only that matter (an empty array if it is not the caller's), which is how
/// a booking's "Open file" link lands on the right client.
///
/// With `limit`, `offset` or `filter` it answers one page instead (`{ items, total, counts,
/// awaiting }`): the Clients tab loads ten clients at a time this way, waiting ones first.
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
    let matter_id = parse_matter_id(&query)?;
    if let Some(page) = parse_matter_page(&query)? {
        return matter_page(
            pool.get_ref(),
            claims.user_id,
            query.status.as_deref(),
            &page,
        )
        .await;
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
              AND ($3::bigint IS NULL OR m.id = $3)
            ORDER BY m.created_at DESC, m.id DESC"#,
        claims.user_id,
        query.status.as_deref(),
        matter_id
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to list matters");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(matters))
}

/// One page of the Clients tab plus the counts its filters and "awaiting" chip show.
///
/// Ordered in SQL so paging is stable: anyone with a booking waiting on the lawyer first, then
/// the soonest session ahead, then the most recent one behind.
async fn matter_page(
    pool: &sqlx::PgPool,
    lawyer_id: i32,
    status: Option<&str>,
    page: &MatterPageParams,
) -> Result<HttpResponse, ApiError> {
    let items = sqlx::query_as!(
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
              AND ($3::text = 'all'
                   OR ($3::text = 'verify' AND COALESCE(s.awaiting_confirmation, 0) > 0)
                   OR ($3::text = 'booked' AND s.next_consultation IS NOT NULL))
            ORDER BY (COALESCE(s.awaiting_confirmation, 0) > 0) DESC,
                     s.next_consultation ASC NULLS LAST,
                     s.last_consultation DESC NULLS LAST,
                     m.id DESC
            LIMIT $4 OFFSET $5"#,
        lawyer_id,
        status,
        page.filter,
        page.limit,
        page.offset
    )
    .fetch_all(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to list a page of matters");
        ApiError::Db(e)
    })?;

    let totals = sqlx::query!(
        r#"SELECT COUNT(*) AS "all!",
                  COUNT(*) FILTER (WHERE COALESCE(s.awaiting_confirmation, 0) > 0) AS "verify!",
                  COUNT(*) FILTER (WHERE s.next_consultation IS NOT NULL) AS "booked!",
                  COALESCE(SUM(s.awaiting_confirmation), 0)::bigint AS "awaiting!"
             FROM matters m
             LEFT JOIN LATERAL (
                   SELECT MIN(ls.start_time) FILTER (WHERE ls.start_time > NOW()) AS next_consultation,
                          COUNT(*) FILTER (WHERE ls.attorney_confirmed = false) AS awaiting_confirmation
                     FROM lawyer_time_slots ls
                    WHERE ls.matter_id = m.id
                      AND ls.lawyer_id = m.lawyer_id
                      AND ls.status = 'booked'
                  ) s ON true
            WHERE m.lawyer_id = $1
              AND ($2::text IS NULL OR m.status = $2)"#,
        lawyer_id,
        status
    )
    .fetch_one(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to count matters");
        ApiError::Db(e)
    })?;

    let counts = MatterCounts {
        all: totals.all,
        verify: totals.verify,
        booked: totals.booked,
    };
    let total = match page.filter.as_str() {
        "verify" => counts.verify,
        "booked" => counts.booked,
        _ => counts.all,
    };
    Ok(HttpResponse::Ok().json(MatterPage {
        items,
        total,
        counts,
        awaiting: totals.awaiting,
    }))
}

/// `None` when no `id` is sent. Refused with a paging option: an id answers one matter, and a page
/// of one would carry counts that look like the caller's whole caseload.
fn parse_matter_id(query: &ListMattersQuery) -> Result<Option<i64>, ApiError> {
    let Some(raw) = query.id.as_deref() else {
        return Ok(None);
    };
    if query.limit.is_some() || query.offset.is_some() || query.filter.is_some() {
        return Err(ApiError::BadRequest(
            "id cannot be combined with limit, offset or filter".into(),
        ));
    }
    raw.trim()
        .parse::<i64>()
        .map(Some)
        .map_err(|_| ApiError::BadRequest("Invalid id".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(limit: Option<&str>, offset: Option<&str>, filter: Option<&str>) -> ListMattersQuery {
        ListMattersQuery {
            limit: limit.map(String::from),
            offset: offset.map(String::from),
            filter: filter.map(String::from),
            ..Default::default()
        }
    }

    #[test]
    fn no_paging_option_keeps_the_plain_array() {
        let q = ListMattersQuery {
            status: Some("open".into()),
            ..Default::default()
        };
        assert_eq!(parse_matter_page(&q).ok().flatten(), None);
    }

    #[test]
    fn any_one_option_switches_to_a_page_with_defaults() {
        let page = parse_matter_page(&query(None, None, Some("all")))
            .ok()
            .flatten()
            .expect("a page");
        assert_eq!(
            page,
            MatterPageParams {
                limit: 10,
                offset: 0,
                filter: "all".into()
            }
        );
    }

    #[test]
    fn numbers_are_clamped_and_junk_falls_back() {
        let page = parse_matter_page(&query(Some("500"), Some("-3"), None))
            .ok()
            .flatten()
            .expect("a page");
        assert_eq!((page.limit, page.offset), (50, 0));

        let page = parse_matter_page(&query(Some("abc"), Some("9999999999"), None))
            .ok()
            .flatten()
            .expect("a page");
        assert_eq!((page.limit, page.offset), (10, 100_000));
    }

    #[test]
    fn known_filters_pass_through() {
        for f in ["verify", "booked"] {
            let page = parse_matter_page(&query(None, None, Some(f)))
                .ok()
                .flatten()
                .expect("a page");
            assert_eq!(page.filter, f);
        }
    }

    #[test]
    fn an_unknown_filter_is_refused() {
        assert!(matches!(
            parse_matter_page(&query(None, None, Some("everyone"))),
            Err(ApiError::BadRequest(_))
        ));
    }

    fn id_query(id: Option<&str>, limit: Option<&str>) -> ListMattersQuery {
        ListMattersQuery {
            id: id.map(String::from),
            limit: limit.map(String::from),
            ..Default::default()
        }
    }

    #[test]
    fn no_id_is_none() {
        assert_eq!(parse_matter_id(&id_query(None, None)).ok().flatten(), None);
    }

    #[test]
    fn id_parses() {
        assert_eq!(
            parse_matter_id(&id_query(Some(" 42 "), None))
                .ok()
                .flatten(),
            Some(42)
        );
    }

    #[test]
    fn non_numeric_id_is_rejected() {
        assert!(matches!(
            parse_matter_id(&id_query(Some("abc"), None)),
            Err(ApiError::BadRequest(_))
        ));
    }

    #[test]
    fn id_with_paging_is_rejected() {
        assert!(matches!(
            parse_matter_id(&id_query(Some("42"), Some("10"))),
            Err(ApiError::BadRequest(_))
        ));
    }
}
