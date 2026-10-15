//! Review of lawyers' lost-key reports, under `/api/superadmin/lawyers/lost_key_reports`.
//!
//! The enclosing scope is guarded by `require_tab_lawyers` (the Host and paralegals); every
//! handler also re-reads the caller's role from the DB, because eligibility is a database fact
//! (a deactivated or demoted account must stop at once), not a token claim.
//!
//! A report is decided exactly once: reinstate and decline live here; "move to a new account"
//! is decided inside `lawyer_onboarding::link_lawyer_key`.

use actix_web::{web, HttpResponse};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::lawyer_revocation::upcoming_bookings;
use crate::components::services::lost_key::{clean_note, decided_body, notify_user};
use crate::components::services::notifications::NotifType;
use crate::components::structs::auth::Claims;
use crate::components::structs::roles::is_host_role;

const REPORT_STATUSES: [&str; 4] = ["pending", "reinstated", "moved", "declined"];
const AUDIT_LIMIT: i64 = 50;

fn db(what: &'static str) -> impl Fn(sqlx::Error) -> ApiError {
    move |e| {
        error!(error = ?e, "DB error {what}");
        ApiError::Db(e)
    }
}

/// Host or paralegal, active, per the DB. The tab guard has already run; this is the
/// authoritative check.
async fn require_reviewer(pool: &PgPool, claims: &Claims) -> Result<(), ApiError> {
    let row: Option<(String, bool)> =
        sqlx::query_as("SELECT role, deactivated_at IS NOT NULL FROM users WHERE id = $1")
            .bind(claims.user_id)
            .fetch_optional(pool)
            .await
            .map_err(db("loading reviewer role"))?;
    match row {
        Some((role, false)) if is_host_role(&role) || role == "paralegal" => Ok(()),
        _ => Err(ApiError::Forbidden("Not allowed".into())),
    }
}

/// The SQL status filter for a `?status=` value: `None` means every status. `approved` is the
/// UI's grouping of reinstated + moved.
fn status_filter(raw: Option<&str>) -> Result<Option<Vec<String>>, ApiError> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(Some(vec!["pending".into()])),
        Some("all") => Ok(None),
        Some("approved") => Ok(Some(vec!["reinstated".into(), "moved".into()])),
        Some(s) if REPORT_STATUSES.contains(&s) => Ok(Some(vec![s.to_string()])),
        Some(_) => Err(ApiError::BadRequest(
            "status must be pending, reinstated, moved, declined, approved or all".into(),
        )),
    }
}

#[derive(Deserialize)]
pub struct ListQuery {
    status: Option<String>,
}

#[derive(sqlx::FromRow)]
struct ReportRow {
    id: i64,
    user_id: i32,
    lawyer_name: Option<String>,
    current_npub: String,
    reported_npub: String,
    reported_at: DateTime<Utc>,
    status: String,
    decided_at: Option<DateTime<Utc>>,
    decided_by_npub: Option<String>,
    decided_by_name: Option<String>,
    new_npub: Option<String>,
    decision_note: Option<String>,
}

#[derive(Serialize)]
struct DecidedBy {
    npub: String,
    name: Option<String>,
}

#[derive(Serialize)]
struct ReportItem {
    id: i64,
    user_id: i32,
    lawyer_name: Option<String>,
    current_npub: String,
    reported_npub: String,
    reported_at: DateTime<Utc>,
    status: String,
    decided_at: Option<DateTime<Utc>>,
    decided_by: Option<DecidedBy>,
    new_npub: Option<String>,
    decision_note: Option<String>,
}

impl From<ReportRow> for ReportItem {
    fn from(r: ReportRow) -> Self {
        ReportItem {
            id: r.id,
            user_id: r.user_id,
            lawyer_name: r.lawyer_name,
            current_npub: r.current_npub,
            reported_npub: r.reported_npub,
            reported_at: r.reported_at,
            status: r.status,
            decided_at: r.decided_at,
            decided_by: r.decided_by_npub.map(|npub| DecidedBy {
                npub,
                name: r.decided_by_name,
            }),
            new_npub: r.new_npub,
            decision_note: r.decision_note,
        }
    }
}

const REPORT_SELECT: &str =
    "SELECT r.id, r.user_id,
            COALESCE(NULLIF(btrim(lp.verified_name), ''), NULLIF(btrim(lp.nostr_display_name), '')) AS lawyer_name,
            u.npub AS current_npub, r.reported_npub, r.reported_at, r.status, r.decided_at,
            d.npub AS decided_by_npub, ap.full_name AS decided_by_name, r.new_npub, r.decision_note
       FROM lost_key_reports r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN lawyer_profiles lp ON lp.user_id = r.user_id
       LEFT JOIN users d ON d.id = r.decided_by_user_id
       LEFT JOIN admin_persona_profiles ap ON ap.user_id = r.decided_by_user_id";

/// GET /api/superadmin/lawyers/lost_key_reports?status=pending|reinstated|moved|declined|approved|all
/// Default `pending`; newest report first.
pub async fn list_reports(
    claims: Claims,
    pool: web::Data<PgPool>,
    query: web::Query<ListQuery>,
) -> Result<HttpResponse, ApiError> {
    require_reviewer(pool.get_ref(), &claims).await?;
    let filter = status_filter(query.status.as_deref())?;
    let sql = format!(
        "{REPORT_SELECT} WHERE ($1::text[] IS NULL OR r.status = ANY($1)) ORDER BY r.reported_at DESC, r.id DESC"
    );
    let rows: Vec<ReportRow> = sqlx::query_as(&sql)
        .bind(filter)
        .fetch_all(pool.get_ref())
        .await
        .map_err(db("listing lost-key reports"))?;
    let items: Vec<ReportItem> = rows.into_iter().map(Into::into).collect();
    Ok(HttpResponse::Ok().json(items))
}

async fn load_report(pool: &PgPool, id: i64) -> Result<ReportRow, ApiError> {
    let sql = format!("{REPORT_SELECT} WHERE r.id = $1");
    sqlx::query_as::<_, ReportRow>(&sql)
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(db("loading lost-key report"))?
        .ok_or_else(|| ApiError::NotFound("Report not found".into()))
}

/// What the lost key touches. Payments are the slots still awaiting payment confirmation
/// (`pending`, not yet ended) and the lawyer's refunds that are not settled or cancelled;
/// chats are the lawyer's conversations that hold at least one message.
async fn affected(pool: &PgPool, user_id: i32) -> Result<Value, ApiError> {
    let bookings = upcoming_bookings(pool, user_id).await;
    let pending_slots: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM lawyer_time_slots
          WHERE lawyer_id = $1 AND client_id IS NOT NULL AND status = 'pending' AND end_time > now()",
    )
    .bind(user_id as i64)
    .fetch_one(pool)
    .await
    .map_err(db("counting pending slots"))?;
    let open_refunds: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM refund_requests
          WHERE lawyer_id = $1 AND status NOT IN ('settled', 'cancelled')",
    )
    .bind(user_id as i64)
    .fetch_one(pool)
    .await
    .map_err(db("counting open refunds"))?;
    let open_chats: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM conversations
          WHERE (user_a_id = $1 OR user_b_id = $1) AND last_message_at IS NOT NULL",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await
    .map_err(db("counting open chats"))?;
    Ok(json!({
        "upcoming_bookings": bookings,
        "payments": { "pending_slots": pending_slots, "open_refunds": open_refunds },
        "open_chats": open_chats,
    }))
}

#[derive(sqlx::FromRow, Serialize)]
struct AuditRow {
    id: i64,
    occurred_at: DateTime<Utc>,
    event_type: String,
    severity: String,
    message: String,
    actor_npub: Option<String>,
    actor_role: Option<String>,
    details: Option<Value>,
}

async fn audit_trail(
    pool: &PgPool,
    user_id: i32,
    npubs: &[&str],
) -> Result<Vec<AuditRow>, ApiError> {
    sqlx::query_as(
        "SELECT id, occurred_at, event_type, severity, message, actor_npub, actor_role, details
           FROM audit_logs
          WHERE (event_type IN ('auth.lost_device_reported', 'lawyer.verification_revoked', 'lawyer.key_linked')
                 OR event_type LIKE 'lost\\_key.%')
            AND (actor_user_id = $1
                 OR details ->> 'lawyer_user_id' = $2
                 OR details ->> 'user_id' = $2
                 OR details ->> 'lawyer_npub' = ANY($3)
                 OR details ->> 'old_npub' = ANY($3)
                 OR details ->> 'new_npub' = ANY($3))
          ORDER BY occurred_at DESC, id DESC
          LIMIT $4",
    )
    .bind(user_id)
    .bind(user_id.to_string())
    .bind(npubs.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    .bind(AUDIT_LIMIT)
    .fetch_all(pool)
    .await
    .map_err(db("loading lost-key audit trail"))
}

/// Pending applications from other accounts whose roll number matches this lawyer's.
async fn link_candidates(pool: &PgPool, user_id: i32) -> Result<Vec<Value>, ApiError> {
    let rows: Vec<(String, Option<String>, i64, DateTime<Utc>)> = sqlx::query_as(
        "SELECT DISTINCT ON (u.id) u.npub, s.full_name, s.id, s.created_at
           FROM affidavit_screening_submissions s
           JOIN users u ON u.id = s.lawyer_id
           LEFT JOIN lawyer_profiles lp ON lp.user_id = u.id
          WHERE s.status = 'pending' AND s.lawyer_id <> $1
            AND (s.roll_number_hmac = (SELECT roll_number_hmac FROM lawyer_profiles WHERE user_id = $1)
                 OR lp.roll_number_hmac = (SELECT roll_number_hmac FROM lawyer_profiles WHERE user_id = $1))
          ORDER BY u.id, s.created_at DESC",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .map_err(db("loading link candidates"))?;
    Ok(rows
        .into_iter()
        .map(|(npub, name, submission_id, submitted_at)| {
            json!({ "npub": npub, "name": name, "submission_id": submission_id,
                    "submitted_at": submitted_at })
        })
        .collect())
}

/// GET /api/superadmin/lawyers/lost_key_reports/{id}
pub async fn get_report(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    require_reviewer(pool.get_ref(), &claims).await?;
    let report = load_report(pool.get_ref(), path.into_inner()).await?;
    let user_id = report.user_id;
    let affected = affected(pool.get_ref(), user_id).await?;
    let audit = audit_trail(
        pool.get_ref(),
        user_id,
        &[&report.current_npub, &report.reported_npub],
    )
    .await?;
    let candidates = link_candidates(pool.get_ref(), user_id).await?;
    let mut body = serde_json::to_value(ReportItem::from(report))
        .map_err(|e| ApiError::Internal(e.to_string()))?;
    body["affected"] = affected;
    body["audit"] = json!(audit);
    body["link_candidates"] = json!(candidates);
    Ok(HttpResponse::Ok().json(body))
}

#[derive(Deserialize, Default)]
pub struct DecisionRequest {
    #[serde(default)]
    note: Option<String>,
}

#[derive(Clone, Copy)]
enum Decision {
    Reinstate,
    Decline,
}

impl Decision {
    fn status(self) -> &'static str {
        match self {
            Decision::Reinstate => "reinstated",
            Decision::Decline => "declined",
        }
    }
    fn event(self) -> &'static str {
        match self {
            Decision::Reinstate => "lost_key.reinstated",
            Decision::Decline => "lost_key.declined",
        }
    }
    fn message(self) -> &'static str {
        match self {
            Decision::Reinstate => "Lost-key report reinstated: the key may sign in again",
            Decision::Decline => "Lost-key report declined: the key stays compromised",
        }
    }
}

async fn decide(
    claims: Claims,
    pool: &PgPool,
    cache: &ApprovalCache,
    id: i64,
    body: Option<web::Json<DecisionRequest>>,
    decision: Decision,
) -> Result<HttpResponse, ApiError> {
    require_reviewer(pool, &claims).await?;
    let note = clean_note(body.as_ref().and_then(|b| b.note.as_deref()))?;

    let mut tx = pool.begin().await.map_err(db("starting decision"))?;
    let row: Option<(i32, String, String)> = sqlx::query_as(
        "SELECT user_id, status, reported_npub FROM lost_key_reports WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db("locking lost-key report"))?;
    let (user_id, status, reported_npub) =
        row.ok_or_else(|| ApiError::NotFound("Report not found".into()))?;
    if status != "pending" {
        return Err(ApiError::ConflictWithCode(
            "This report was already decided".into(),
            "REPORT_ALREADY_DECIDED",
        ));
    }

    if matches!(decision, Decision::Reinstate) {
        // 'revoked', not active: the lawyer verifies again through VD to get back in.
        sqlx::query(
            "UPDATE lawyer_approval_requests
                SET verification_status = 'revoked', updated_at = now()
              WHERE user_id = $1 AND verification_status = 'compromised'",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(db("reinstating key"))?;
    }
    sqlx::query(
        "UPDATE lost_key_reports
            SET status = $2, decided_by_user_id = $3, decided_at = now(), decision_note = $4
          WHERE id = $1",
    )
    .bind(id)
    .bind(decision.status())
    .bind(claims.user_id)
    .bind(&note)
    .execute(&mut *tx)
    .await
    .map_err(db("recording decision"))?;
    notify_user(
        &mut *tx,
        user_id,
        NotifType::LostKeyDecided,
        &decided_body(decision.status(), None),
        id,
    )
    .await
    .map_err(db("notifying lawyer"))?;
    tx.commit().await.map_err(db("committing decision"))?;
    cache.remove(user_id);

    log_event(
        pool,
        LogEventParams {
            category: "account_admin",
            event_type: decision.event(),
            severity: "warning",
            actor_user_id: Some(claims.user_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: decision.message(),
            details: Some(json!({
                "report_id": id,
                "lawyer_user_id": user_id,
                "lawyer_npub": reported_npub,
                "decided_by_npub": claims.sub,
                "note": note,
            })),
        },
    )
    .await;

    let report = load_report(pool, id).await?;
    Ok(HttpResponse::Ok().json(ReportItem::from(report)))
}

/// POST /api/superadmin/lawyers/lost_key_reports/{id}/reinstate  body `{ note? }`
pub async fn reinstate_report(
    claims: Claims,
    pool: web::Data<PgPool>,
    cache: web::Data<ApprovalCache>,
    path: web::Path<i64>,
    body: Option<web::Json<DecisionRequest>>,
) -> Result<HttpResponse, ApiError> {
    decide(
        claims,
        pool.get_ref(),
        cache.get_ref(),
        path.into_inner(),
        body,
        Decision::Reinstate,
    )
    .await
}

/// POST /api/superadmin/lawyers/lost_key_reports/{id}/decline  body `{ note? }`
pub async fn decline_report(
    claims: Claims,
    pool: web::Data<PgPool>,
    cache: web::Data<ApprovalCache>,
    path: web::Path<i64>,
    body: Option<web::Json<DecisionRequest>>,
) -> Result<HttpResponse, ApiError> {
    decide(
        claims,
        pool.get_ref(),
        cache.get_ref(),
        path.into_inner(),
        body,
        Decision::Decline,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_filter_defaults_to_pending_and_validates() {
        assert_eq!(status_filter(None).unwrap(), Some(vec!["pending".into()]));
        assert_eq!(status_filter(Some("all")).unwrap(), None);
        assert_eq!(
            status_filter(Some("approved")).unwrap(),
            Some(vec!["reinstated".into(), "moved".into()])
        );
        assert_eq!(
            status_filter(Some("declined")).unwrap(),
            Some(vec!["declined".into()])
        );
        assert!(status_filter(Some("bogus")).is_err());
    }

    #[test]
    fn decisions_map_to_status_and_event() {
        assert_eq!(Decision::Reinstate.status(), "reinstated");
        assert_eq!(Decision::Decline.status(), "declined");
        assert_eq!(Decision::Reinstate.event(), "lost_key.reinstated");
        assert_eq!(Decision::Decline.event(), "lost_key.declined");
    }

    #[test]
    fn list_item_nests_the_decider() {
        let row = ReportRow {
            id: 1,
            user_id: 2,
            lawyer_name: None,
            current_npub: "npub1a".into(),
            reported_npub: "npub1a".into(),
            reported_at: Utc::now(),
            status: "declined".into(),
            decided_at: Some(Utc::now()),
            decided_by_npub: Some("npub1b".into()),
            decided_by_name: Some("Pat".into()),
            new_npub: None,
            decision_note: None,
        };
        let v = serde_json::to_value(ReportItem::from(row)).unwrap();
        assert_eq!(v["decided_by"]["npub"], "npub1b");
        assert_eq!(v["decided_by"]["name"], "Pat");
    }
}
