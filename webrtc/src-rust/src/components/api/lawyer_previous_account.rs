//! A lawyer who lost their key and re-registered links their previous account themselves,
//! under `/api/lawyer/previous_account` (web and phone app). Reachable before approval, so the
//! scope uses the plain lawyer-role guard; every fact is re-read from the DB here.
//!
//! The move is `lawyer_onboarding::perform_link` with `approve = false`, allowed only once a Host
//! approved the new submission, so history never moves onto an unvouched key.

use actix_web::cookie::{time::Duration, time::OffsetDateTime, Cookie, SameSite};
use actix_web::{web, HttpResponse};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use tracing::error;

use crate::components::api::lawyer_onboarding::{account_has_activity, perform_link, LinkRequest};
use crate::components::authentication::global_auth::{
    refresh_cookie_name_for_role, set_refresh_cookie,
};
use crate::components::errors::ApiError;
use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::lost_key::{notify_reviewers, reported_body};
use crate::components::services::roll_number;
use crate::components::structs::auth::Claims;

fn db(what: &'static str) -> impl Fn(sqlx::Error) -> ApiError {
    move |e| {
        error!(error = ?e, "DB error {what}");
        ApiError::Db(e)
    }
}

/// Everything eligibility depends on, read from the DB.
#[derive(Debug, Clone)]
pub struct LinkFacts {
    pub linking_enabled: bool,
    /// `verification_status` of the other account holding the same roll number.
    pub candidate_status: Option<String>,
    /// The caller's pending or approved submissions with that roll number.
    pub matching_submissions: usize,
    /// A Host approved the caller's latest submission; only then may history move to this key.
    pub submission_approved: bool,
    pub caller_is_empty: bool,
}

/// `None` when the caller may link; otherwise the machine code saying why not.
pub fn ineligible_reason(f: &LinkFacts) -> Option<&'static str> {
    if !f.linking_enabled {
        return Some("LINKING_DISABLED");
    }
    let Some(status) = f.candidate_status.as_deref() else {
        return Some("NO_PREVIOUS_ACCOUNT");
    };
    if f.matching_submissions != 1 {
        return Some("NO_PREVIOUS_ACCOUNT");
    }
    if !matches!(status, "revoked" | "compromised") {
        return Some("PREVIOUS_ACCOUNT_ACTIVE");
    }
    if !f.submission_approved {
        return Some("SUBMISSION_NOT_APPROVED");
    }
    if !f.caller_is_empty {
        return Some("ACCOUNT_NOT_EMPTY");
    }
    None
}

fn reason_message(code: &str) -> &'static str {
    match code {
        "LINKING_DISABLED" => "Account linking is turned off on this server.",
        "PREVIOUS_ACCOUNT_ACTIVE" => {
            "Your previous account is still verified, so it can't be linked."
        }
        "SUBMISSION_NOT_APPROVED" => {
            "Your new account must be approved first. The Host can link it for you sooner."
        }
        "ACCOUNT_NOT_EMPTY" => {
            "This account already has activity, so it can't replace another one."
        }
        _ => "No previous account was found for you.",
    }
}

struct Candidate {
    npub: String,
    name: Option<String>,
    verification_status: String,
    revoked_at: Option<DateTime<Utc>>,
}

struct Found {
    facts: LinkFacts,
    candidate: Option<Candidate>,
    submission_id: Option<i64>,
}

async fn load(pool: &PgPool, caller_id: i32) -> Result<Found, ApiError> {
    let linking_enabled = roll_number::enabled();
    let latest: Option<(i64, String, String)> = sqlx::query_as(
        "SELECT id, roll_number_hmac, status::text FROM affidavit_screening_submissions
          WHERE lawyer_id = $1 AND status IN ('pending', 'approved') AND roll_number_hmac IS NOT NULL
          ORDER BY created_at DESC, id DESC LIMIT 1",
    )
    .bind(caller_id)
    .fetch_optional(pool)
    .await
    .map_err(db("loading the caller's latest submission"))?;
    let Some((submission_id, hash, sub_status)) = latest else {
        return Ok(Found {
            facts: LinkFacts {
                linking_enabled,
                candidate_status: None,
                matching_submissions: 0,
                submission_approved: false,
                caller_is_empty: true,
            },
            candidate: None,
            submission_id: None,
        });
    };

    let row: Option<(i32, String, Option<String>, Option<String>, Option<DateTime<Utc>>)> =
        sqlx::query_as(
            "SELECT u.id, u.npub,
                    COALESCE(NULLIF(btrim(lp.verified_name), ''), NULLIF(btrim(lp.nostr_display_name), '')),
                    lar.verification_status::text, lar.revoked_at
               FROM lawyer_profiles lp
               JOIN users u ON u.id = lp.user_id AND u.role = 'lawyer'
               LEFT JOIN lawyer_approval_requests lar ON lar.user_id = u.id
              WHERE lp.roll_number_hmac = $1 AND lp.user_id <> $2
              ORDER BY u.id LIMIT 1",
        )
        .bind(&hash)
        .bind(caller_id)
        .fetch_optional(pool)
        .await
        .map_err(db("loading the previous account"))?;
    let matching: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM affidavit_screening_submissions
          WHERE lawyer_id = $1 AND status IN ('pending', 'approved') AND roll_number_hmac = $2",
    )
    .bind(caller_id)
    .bind(&hash)
    .fetch_one(pool)
    .await
    .map_err(db("counting matching submissions"))?;
    let caller_is_empty = !account_has_activity(pool, caller_id)
        .await
        .map_err(db("probing the caller's history"))?;

    let candidate = row.map(|(_, npub, name, status, revoked_at)| Candidate {
        npub,
        name,
        verification_status: status.unwrap_or_else(|| "active".into()),
        revoked_at,
    });
    Ok(Found {
        facts: LinkFacts {
            linking_enabled,
            candidate_status: candidate.as_ref().map(|c| c.verification_status.clone()),
            matching_submissions: matching as usize,
            submission_approved: sub_status == "approved",
            caller_is_empty,
        },
        candidate,
        submission_id: Some(submission_id),
    })
}

/// GET /api/lawyer/previous_account
pub async fn get_previous_account(
    claims: Claims,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let found = load(pool.get_ref(), claims.user_id).await?;
    let reason = ineligible_reason(&found.facts);
    Ok(HttpResponse::Ok().json(json!({
        "candidate": found.candidate.as_ref().map(|c| json!({
            "npub": c.npub,
            "name": c.name,
            "verification_status": c.verification_status,
            "revoked_at": c.revoked_at,
        })),
        "eligible": reason.is_none(),
        "reason_code": reason,
    })))
}

#[derive(Deserialize)]
pub struct LinkBody {
    pub old_npub: String,
}

/// POST /api/lawyer/previous_account/link
///
/// Ends the caller's sessions: their account row is replaced by the previous one, so the
/// client must sign in again. The access token already issued lives out its few minutes.
pub async fn link_previous_account(
    claims: Claims,
    pool: web::Data<PgPool>,
    cache: web::Data<ApprovalCache>,
    body: web::Json<LinkBody>,
) -> Result<HttpResponse, ApiError> {
    let found = load(pool.get_ref(), claims.user_id).await?;
    let conflict =
        |code: &'static str| ApiError::ConflictWithCode(reason_message(code).into(), code);
    let (Some(candidate), Some(submission_id)) = (found.candidate.as_ref(), found.submission_id)
    else {
        return Err(conflict("NO_PREVIOUS_ACCOUNT"));
    };
    if candidate.npub != body.old_npub.trim() {
        return Err(conflict("NO_PREVIOUS_ACCOUNT"));
    }
    if let Some(code) = ineligible_reason(&found.facts) {
        return Err(conflict(code));
    }

    let outcome = perform_link(
        pool.get_ref(),
        cache.get_ref(),
        &LinkRequest {
            old_npub: &candidate.npub,
            new_npub: &claims.sub,
            submission_id,
            approve: false,
            decided_by: None,
        },
    )
    .await?;

    let name = candidate.name.as_deref().unwrap_or(&candidate.npub);
    if let Some(report_id) = outcome.moved_report {
        let notified = notify_reviewers(
            pool.get_ref(),
            report_id,
            &reported_body(name, &candidate.npub, Utc::now()),
        )
        .await;
        if let Err(e) = notified {
            error!(error = ?e, report_id, "failed to notify reviewers of a self-link");
        }
    }
    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "lawyer.self_linked_previous_account",
            severity: "warning",
            // The caller's own row was folded into the old one, which now holds this key.
            actor_user_id: Some(outcome.old_id),
            actor_npub: Some(&claims.sub),
            actor_role: Some(&claims.role),
            message: "Lawyer linked their previous account to a new key",
            details: Some(json!({
                "user_id": outcome.old_id,
                "old_npub": candidate.npub,
                "new_npub": claims.sub,
                "submission_id": submission_id,
                "matched_by": outcome.matched_by,
                "approved": outcome.approved,
                "report_id": outcome.moved_report,
            })),
        },
    )
    .await;

    let end_cookie = Cookie::build(refresh_cookie_name_for_role(&claims.role), "")
        .path("/")
        .http_only(true)
        .same_site(SameSite::None)
        .secure(true)
        .max_age(Duration::seconds(0))
        .expires(OffsetDateTime::now_utc() - Duration::seconds(1))
        .finish();
    let mut response = HttpResponse::Ok();
    set_refresh_cookie(&mut response, &end_cookie);
    Ok(response.json(json!({ "status": "linked", "reauth_required": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts() -> LinkFacts {
        LinkFacts {
            linking_enabled: true,
            candidate_status: Some("revoked".into()),
            matching_submissions: 1,
            submission_approved: true,
            caller_is_empty: true,
        }
    }

    #[test]
    fn a_pending_submission_cannot_self_link() {
        let mut f = facts();
        f.submission_approved = false;
        assert_eq!(ineligible_reason(&f), Some("SUBMISSION_NOT_APPROVED"));
    }

    #[test]
    fn a_revoked_or_compromised_match_is_eligible() {
        assert_eq!(ineligible_reason(&facts()), None);
        let f = LinkFacts {
            candidate_status: Some("compromised".into()),
            ..facts()
        };
        assert_eq!(ineligible_reason(&f), None);
    }

    #[test]
    fn disabled_linking_wins() {
        let f = LinkFacts {
            linking_enabled: false,
            candidate_status: None,
            ..facts()
        };
        assert_eq!(ineligible_reason(&f), Some("LINKING_DISABLED"));
    }

    #[test]
    fn no_candidate_or_ambiguous_submissions_is_no_previous_account() {
        let none = LinkFacts {
            candidate_status: None,
            ..facts()
        };
        assert_eq!(ineligible_reason(&none), Some("NO_PREVIOUS_ACCOUNT"));
        for n in [0, 2] {
            let f = LinkFacts {
                matching_submissions: n,
                ..facts()
            };
            assert_eq!(ineligible_reason(&f), Some("NO_PREVIOUS_ACCOUNT"));
        }
    }

    #[test]
    fn an_active_previous_account_is_refused() {
        let f = LinkFacts {
            candidate_status: Some("active".into()),
            ..facts()
        };
        assert_eq!(ineligible_reason(&f), Some("PREVIOUS_ACCOUNT_ACTIVE"));
    }

    #[test]
    fn a_non_empty_caller_is_refused() {
        let f = LinkFacts {
            caller_is_empty: false,
            ..facts()
        };
        assert_eq!(ineligible_reason(&f), Some("ACCOUNT_NOT_EMPTY"));
    }
}
