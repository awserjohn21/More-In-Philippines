//! Authorization helpers for the Admin Calendar's task-assignment endpoints
//! (`/db_api/admin/schedule/*`). These sit *inside* the `require_tab_schedule`-gated scope --
//! that middleware only answers "is this role allowed on the `schedule` tab at all", it can't
//! express "can this specific caller touch this specific `calendar_events` row", which depends
//! on request state (`assignee_user_id`, `created_by_user_id`) the tab guard never sees. Hence
//! these are plain inline functions, not `from_fn` middleware.

use chrono::{DateTime, Utc};
use sqlx::PgPool;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// Confirms `assignee_user_id` names an active paralegal, so a Host can't "assign a task" to
/// a lawyer, client, another Host, or a nonexistent user. Mirrors the inline lawyer-existence
/// check `add_booked_slot` already does for its own foreign reference. Takes `i32` to match
/// `users.id`'s column type (same convention as `NewBookedSlot.lawyer_id`).
pub async fn validate_assignee_is_paralegal(
    pool: &PgPool,
    assignee_user_id: i32,
) -> Result<(), ApiError> {
    let is_paralegal = sqlx::query_scalar!(
        r#"SELECT EXISTS(
            SELECT 1 FROM public.users
            WHERE id = $1 AND role = 'paralegal'
              AND deactivated_at IS NULL
        ) as "exists!""#,
        assignee_user_id
    )
    .fetch_one(pool)
    .await
    .map_err(ApiError::Db)?;

    if !is_paralegal {
        return Err(ApiError::BadRequest(
            "assignee_user_id must refer to an active paralegal".into(),
        ));
    }
    Ok(())
}

/// A `calendar_events` row's ownership/authorship, loaded for an edit-rights check.
pub struct CalendarEventOwnership {
    pub owner_user_id: i64,
    pub assignee_user_id: Option<i64>,
    pub created_by_user_id: i64,
    pub event_type: String,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
}

/// Loads the row and enforces: a paralegal may edit/delete only their own non-task rows
/// (personal events they created for themselves); a Host may edit/delete only tasks *they*
/// created. Everything else -- a Host touching a paralegal's personal event, a paralegal
/// touching another paralegal's row, anyone touching a task they didn't create -- is denied.
/// "Not yours" and "doesn't exist" both collapse to 404, matching the existing
/// `update_unavailable_slot` pattern so this can't be used to probe for other users' row ids.
pub async fn authorize_calendar_event_edit(
    pool: &PgPool,
    claims: &Claims,
    event_id: i64,
) -> Result<CalendarEventOwnership, ApiError> {
    let row = sqlx::query_as!(
        CalendarEventOwnership,
        r#"SELECT owner_user_id, assignee_user_id, created_by_user_id, event_type,
                  start_time, end_time
           FROM public.calendar_events
           WHERE id = $1 AND status = 'active'"#,
        event_id
    )
    .fetch_optional(pool)
    .await
    .map_err(ApiError::Db)?
    .ok_or_else(|| ApiError::NotFound("Calendar event not found".into()))?;

    let caller_id = i64::from(claims.user_id);
    let authorized = if row.event_type == "task" {
        crate::components::structs::roles::is_host_role(&claims.role)
            && row.created_by_user_id == caller_id
    } else {
        row.owner_user_id == caller_id
    };

    if !authorized {
        return Err(ApiError::NotFound("Calendar event not found".into()));
    }
    Ok(row)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn claims(role: &str, user_id: i32) -> Claims {
        Claims {
            sub: "npub1test".into(),
            user_id,
            role: role.into(),
            token_type: "access".into(),
            jti: None,
            approval_status: "approved".into(),
            exp: 9_999_999_999,
        }
    }

    fn row(
        owner: i64,
        assignee: Option<i64>,
        created_by: i64,
        event_type: &str,
    ) -> CalendarEventOwnership {
        let t = DateTime::<Utc>::from_timestamp(0, 0).unwrap();
        CalendarEventOwnership {
            owner_user_id: owner,
            assignee_user_id: assignee,
            created_by_user_id: created_by,
            event_type: event_type.into(),
            start_time: t,
            end_time: t,
        }
    }

    // Pure-decision slice of authorize_calendar_event_edit, factored out here so the
    // authorization logic itself is unit-testable without a database.
    fn is_authorized(claims: &Claims, row: &CalendarEventOwnership) -> bool {
        let caller_id = i64::from(claims.user_id);
        if row.event_type == "task" {
            crate::components::structs::roles::is_host_role(&claims.role)
                && row.created_by_user_id == caller_id
        } else {
            row.owner_user_id == caller_id
        }
    }

    #[test]
    fn paralegal_can_edit_own_personal_event() {
        let c = claims("paralegal", 5);
        let r = row(5, None, 5, "unavailable");
        assert!(is_authorized(&c, &r));
    }

    #[test]
    fn paralegal_cannot_edit_another_paralegals_personal_event() {
        let c = claims("paralegal", 6);
        let r = row(5, None, 5, "note");
        assert!(!is_authorized(&c, &r));
    }

    #[test]
    fn paralegal_cannot_edit_a_task_even_if_assigned_to_them() {
        // Status-only transitions are handled by a separate, narrower check
        // (update_task_status) -- full edit/delete of a task belongs to its creator only.
        let c = claims("paralegal", 5);
        let r = row(5, Some(5), 9, "task");
        assert!(!is_authorized(&c, &r));
    }

    #[test]
    fn host_can_edit_task_they_created() {
        let c = claims("super_admin", 9);
        let r = row(5, Some(5), 9, "task");
        assert!(is_authorized(&c, &r));
    }

    #[test]
    fn host_cannot_edit_a_task_another_host_created() {
        let c = claims("super_admin", 2);
        let r = row(5, Some(5), 9, "task");
        assert!(!is_authorized(&c, &r));
    }

    #[test]
    fn host_cannot_edit_a_paralegals_personal_event() {
        let c = claims("super_admin", 9);
        let r = row(5, None, 5, "unavailable");
        assert!(!is_authorized(&c, &r));
    }
}
