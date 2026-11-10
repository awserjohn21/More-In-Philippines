//! Whether a pro bono client may message their lawyer, and the one-line status their chat shows.
//!
//! A client with a pro bono request to a lawyer can only read that lawyer's messages until the
//! lawyer taps Allow chat (`chat_gates`, migration 132). The request's status and any booking never
//! open it: the lawyer decides. Pairs with no request are never gated. Messages travel over Nostr
//! relays, which the server cannot stop, so the apps enforce this; the server answers what the
//! gate is and refuses the old `/api/chat/send` and `/ws/dm` paths.

use actix_web::{web, HttpResponse};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::chat_auth::{chat_party, resolve_chat_peer, ChatParty};
use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// The upcoming booking between the pair that the status line speaks of.
#[derive(Debug, Clone, PartialEq)]
pub struct UpcomingBooking {
    pub starts_at: DateTime<Utc>,
    pub attorney_confirmed: bool,
    pub pending_reschedule: bool,
}

/// Gated unless the lawyer allowed it. Approval and bookings do not count, by decision.
pub fn gated(pro_bono: bool, allowed: Option<bool>) -> bool {
    pro_bono && allowed != Some(true)
}

/// The most relevant line: a booking's state beats the pro bono request's.
pub fn status_label(
    latest_request: Option<&str>,
    upcoming: Option<&UpcomingBooking>,
    refund_pending: bool,
) -> Option<String> {
    let booking = match upcoming {
        Some(b) if b.pending_reschedule => Some("Reschedule requested"),
        _ if refund_pending => Some("Refund pending"),
        Some(b) if !b.attorney_confirmed => Some("Awaiting confirmation"),
        Some(_) => Some("Upcoming"),
        None => None,
    };
    booking
        .or(match latest_request {
            Some("pending") => Some("Pro bono request pending"),
            Some("approved") => Some("Pro bono request approved"),
            Some("rejected") => Some("Pro bono request not approved"),
            _ => None,
        })
        .map(str::to_string)
}

/// What the database knows about one lawyer and client.
struct PairFacts {
    latest_request: Option<String>,
    allowed: Option<bool>,
    upcoming: Option<UpcomingBooking>,
    refund_pending: bool,
}

impl PairFacts {
    fn pro_bono(&self) -> bool {
        self.latest_request.is_some()
    }
}

async fn pair_facts(
    pool: &PgPool,
    lawyer_id: i32,
    client_id: i32,
) -> Result<PairFacts, sqlx::Error> {
    let (latest_request, allowed, refund_pending): (Option<String>, Option<bool>, bool) =
        sqlx::query_as(
            "SELECT
                (SELECT s.status FROM screening_submissions s
                  WHERE s.lawyer_id = $1 AND s.client_id = $2
                  ORDER BY s.created_at DESC LIMIT 1),
                (SELECT g.allowed FROM chat_gates g WHERE g.lawyer_id = $1 AND g.client_id = $2),
                EXISTS (SELECT 1 FROM refund_requests rf
                          JOIN lawyer_time_slots t ON t.id = rf.slot_id
                         WHERE t.lawyer_id = $1 AND t.client_id = $2
                           AND rf.status NOT IN ('cancelled', 'settled'))",
        )
        .bind(lawyer_id)
        .bind(client_id)
        .fetch_one(pool)
        .await?;

    let upcoming: Option<(DateTime<Utc>, bool, bool)> = sqlx::query_as(
        "SELECT t.start_time, t.attorney_confirmed,
                EXISTS (SELECT 1 FROM booking_reschedule_requests r
                         WHERE r.slot_id = t.id AND r.status = 'pending')
           FROM lawyer_time_slots t
          WHERE t.lawyer_id = $1 AND t.client_id = $2
            AND t.status = 'booked' AND t.end_time > now()
          ORDER BY t.start_time LIMIT 1",
    )
    .bind(lawyer_id)
    .bind(client_id)
    .fetch_optional(pool)
    .await?;

    Ok(PairFacts {
        latest_request,
        allowed,
        upcoming: upcoming.map(|(starts_at, attorney_confirmed, pending_reschedule)| {
            UpcomingBooking {
                starts_at,
                attorney_confirmed,
                pending_reschedule,
            }
        }),
        refund_pending,
    })
}

/// True when `sender` is a client this `recipient` lawyer has not let write. Used by the send
/// paths; a request row between them already proves who is the client and who the lawyer.
pub async fn client_send_refused(
    pool: &PgPool,
    sender: i32,
    recipient: i32,
) -> Result<bool, sqlx::Error> {
    let (pro_bono, allowed): (bool, Option<bool>) = sqlx::query_as(
        "SELECT
            EXISTS (SELECT 1 FROM screening_submissions s WHERE s.lawyer_id = $1 AND s.client_id = $2),
            (SELECT g.allowed FROM chat_gates g WHERE g.lawyer_id = $1 AND g.client_id = $2)",
    )
    .bind(recipient)
    .bind(sender)
    .fetch_one(pool)
    .await?;
    Ok(gated(pro_bono, allowed))
}

/// The pro bono clients this lawyer has not let write: their messages raise no unread count or
/// alert on the website. Empty for anyone else.
pub async fn silenced_clients(
    pool: &PgPool,
    lawyer_id: i32,
) -> Result<std::collections::HashSet<i32>, sqlx::Error> {
    let ids: Vec<i32> = sqlx::query_scalar(
        "SELECT DISTINCT s.client_id FROM screening_submissions s
          WHERE s.lawyer_id = $1
            AND NOT EXISTS (SELECT 1 FROM chat_gates g
                             WHERE g.lawyer_id = s.lawyer_id AND g.client_id = s.client_id
                               AND g.allowed)",
    )
    .bind(lawyer_id)
    .fetch_all(pool)
    .await?;
    Ok(ids.into_iter().collect())
}

/// The gate as one side of the chat sees it. A client never learns `silenced` or `can_change`.
#[derive(Debug, Serialize, PartialEq)]
pub struct ChatGateView {
    pub can_send: bool,
    pub silenced: bool,
    pub can_change: bool,
    pub pro_bono: bool,
    pub status: Option<String>,
    pub starts_at: Option<DateTime<Utc>>,
}

impl ChatGateView {
    fn open() -> Self {
        Self {
            can_send: true,
            silenced: false,
            can_change: false,
            pro_bono: false,
            status: None,
            starts_at: None,
        }
    }

    fn for_side(caller_is_lawyer: bool, facts: &PairFacts) -> Self {
        let is_gated = gated(facts.pro_bono(), facts.allowed);
        Self {
            can_send: caller_is_lawyer || !is_gated,
            silenced: caller_is_lawyer && is_gated,
            can_change: caller_is_lawyer && facts.pro_bono(),
            pro_bono: facts.pro_bono(),
            status: status_label(
                facts.latest_request.as_deref(),
                facts.upcoming.as_ref(),
                facts.refund_pending,
            ),
            starts_at: facts.upcoming.as_ref().map(|b| b.starts_at),
        }
    }
}

fn db_error(e: sqlx::Error) -> ApiError {
    error!(error = ?e, "[chat-gate] lookup failed");
    ApiError::Db(e)
}

/// `GET /api/chat/gate/{peer_npub}`: whether the caller may write to this peer, and the status
/// line both sides show. Opened by either app when a chat opens.
pub async fn get_chat_gate(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let pool = pool.get_ref();
    let caller = claims.user_id;
    let peer = resolve_chat_peer(pool, caller, &path.into_inner()).await?;
    let caller_party = chat_party(pool, caller).await.map_err(db_error)?;
    let peer_party = chat_party(pool, peer).await.map_err(db_error)?;

    let view = match (caller_party, peer_party) {
        (Some(ChatParty::Client), Some(ChatParty::Lawyer)) => ChatGateView::for_side(
            false,
            &pair_facts(pool, peer, caller).await.map_err(db_error)?,
        ),
        (Some(ChatParty::Lawyer), Some(ChatParty::Client)) => ChatGateView::for_side(
            true,
            &pair_facts(pool, caller, peer).await.map_err(db_error)?,
        ),
        _ => ChatGateView::open(),
    };
    Ok(HttpResponse::Ok().json(view))
}

#[derive(Debug, Deserialize)]
pub struct SetChatGateBody {
    pub allowed: bool,
}

/// Only an approved lawyer, and only for a client with a pro bono request to them.
fn may_set(caller: Option<ChatParty>, pro_bono: bool) -> Result<(), ApiError> {
    if caller != Some(ChatParty::Lawyer) {
        return Err(ApiError::Forbidden("Only a lawyer can change this.".into()));
    }
    if !pro_bono {
        return Err(ApiError::NotFound(
            "No pro bono request from this client.".into(),
        ));
    }
    Ok(())
}

/// `PUT /api/chat/gate/{client_npub}`: the lawyer's Allow chat / Close chat, from the queue or
/// the chat. Only for a client who has a pro bono request with this lawyer.
pub async fn set_chat_gate(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
    body: web::Json<SetChatGateBody>,
) -> Result<HttpResponse, ApiError> {
    let pool = pool.get_ref();
    let lawyer = claims.user_id;
    let party = chat_party(pool, lawyer).await.map_err(db_error)?;
    may_set(party, true)?;
    let client = resolve_chat_peer(pool, lawyer, &path.into_inner()).await?;
    let facts = pair_facts(pool, lawyer, client).await.map_err(db_error)?;
    may_set(party, facts.pro_bono())?;

    sqlx::query(
        "INSERT INTO chat_gates (lawyer_id, client_id, allowed, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (lawyer_id, client_id)
         DO UPDATE SET allowed = EXCLUDED.allowed, updated_at = now()",
    )
    .bind(lawyer)
    .bind(client)
    .bind(body.allowed)
    .execute(pool)
    .await
    .map_err(db_error)?;

    let facts = PairFacts {
        allowed: Some(body.allowed),
        ..facts
    };
    Ok(HttpResponse::Ok().json(ChatGateView::for_side(true, &facts)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn booking(confirmed: bool, reschedule: bool) -> UpcomingBooking {
        UpcomingBooking {
            starts_at: Utc::now(),
            attorney_confirmed: confirmed,
            pending_reschedule: reschedule,
        }
    }

    fn facts(
        request: Option<&str>,
        allowed: Option<bool>,
        upcoming: Option<UpcomingBooking>,
    ) -> PairFacts {
        PairFacts {
            latest_request: request.map(str::to_string),
            allowed,
            upcoming,
            refund_pending: false,
        }
    }

    #[test]
    fn only_the_lawyers_allow_opens_a_pro_bono_pair() {
        assert!(!gated(false, None), "no request between them: never gated");
        assert!(gated(true, None));
        assert!(gated(true, Some(false)));
        assert!(!gated(true, Some(true)));
    }

    #[test]
    fn approval_and_a_booking_leave_the_client_gated() {
        let f = facts(Some("approved"), None, Some(booking(true, false)));
        let client = ChatGateView::for_side(false, &f);
        assert!(!client.can_send);
        assert_eq!(client.status.as_deref(), Some("Upcoming"));
    }

    #[test]
    fn the_lawyer_always_sends_and_sees_the_silence() {
        let f = facts(Some("rejected"), None, None);
        let lawyer = ChatGateView::for_side(true, &f);
        assert!(lawyer.can_send && lawyer.silenced && lawyer.can_change);

        let allowed = ChatGateView::for_side(true, &facts(Some("rejected"), Some(true), None));
        assert!(!allowed.silenced && allowed.can_change);
    }

    #[test]
    fn a_client_never_learns_silenced_or_can_change() {
        for allowed in [None, Some(false), Some(true)] {
            let v = ChatGateView::for_side(false, &facts(Some("pending"), allowed, None));
            assert!(!v.silenced && !v.can_change);
        }
    }

    #[test]
    fn only_a_lawyer_with_a_pro_bono_client_may_set_the_gate() {
        assert!(matches!(
            may_set(Some(ChatParty::Client), true),
            Err(ApiError::Forbidden(_))
        ));
        assert!(matches!(may_set(None, true), Err(ApiError::Forbidden(_))));
        assert!(matches!(
            may_set(Some(ChatParty::Lawyer), false),
            Err(ApiError::NotFound(_))
        ));
        assert!(may_set(Some(ChatParty::Lawyer), true).is_ok());
    }

    #[test]
    fn status_line_prefers_the_booking() {
        assert_eq!(
            status_label(Some("approved"), Some(&booking(true, true)), true).as_deref(),
            Some("Reschedule requested")
        );
        assert_eq!(
            status_label(Some("approved"), Some(&booking(false, false)), true).as_deref(),
            Some("Refund pending")
        );
        assert_eq!(
            status_label(Some("approved"), Some(&booking(false, false)), false).as_deref(),
            Some("Awaiting confirmation")
        );
        assert_eq!(
            status_label(Some("approved"), Some(&booking(true, false)), false).as_deref(),
            Some("Upcoming")
        );
        assert_eq!(
            status_label(Some("rejected"), None, false).as_deref(),
            Some("Pro bono request not approved")
        );
        assert_eq!(
            status_label(Some("pending"), None, false).as_deref(),
            Some("Pro bono request pending")
        );
        assert_eq!(status_label(None, None, false), None);
    }
}
