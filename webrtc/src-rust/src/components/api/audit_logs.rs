//! GET /api/audit_logs -- paginated, filterable read path for the structured audit log.
//! Gated by the `logs` tab authorization matrix (bounded by the super_admin/paralegal
//! ceiling), not a hardcoded role check -- see `authentication::tab_guard`.

use actix_web::{web, HttpRequest, HttpResponse};
use sqlx::{PgPool, Postgres, QueryBuilder};
use tracing::error;

use crate::components::authentication::tab_guard::require_tab_access;
use crate::components::errors::ApiError;
use crate::components::structs::audit_log::{AuditLogItem, AuditLogPage};
use crate::components::structs::tab_permissions::TAB_LOGS;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;

struct LogsQuery {
    category: Option<String>,
    severity: Option<String>,
    limit: i64,
    offset: i64,
}

/// Blank filters mean "all"; the page size is clamped to 1..=MAX_LIMIT.
fn parse_logs_query(query: &std::collections::HashMap<String, String>) -> LogsQuery {
    let filter = |key: &str| query.get(key).filter(|s| !s.is_empty()).cloned();
    LogsQuery {
        category: filter("category"),
        severity: filter("severity"),
        limit: query
            .get("limit")
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(DEFAULT_LIMIT)
            .clamp(1, MAX_LIMIT),
        offset: query
            .get("offset")
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0)
            .max(0),
    }
}

/// Only the filters actually sent reach the SQL. Written as `$1 IS NULL OR category = $1`,
/// the condition can't use idx_audit_logs_category_occurred_at once Postgres switches the
/// prepared statement to a generic plan, which it does after a few runs on a connection.
fn push_filters<'a>(qb: &mut QueryBuilder<'a, Postgres>, q: &'a LogsQuery) {
    let mut joiner = " WHERE ";
    if let Some(category) = &q.category {
        qb.push(joiner).push("category = ").push_bind(category);
        joiner = " AND ";
    }
    if let Some(severity) = &q.severity {
        qb.push(joiner).push("severity = ").push_bind(severity);
    }
}

fn build_count_query(q: &LogsQuery) -> QueryBuilder<'_, Postgres> {
    let mut qb = QueryBuilder::<Postgres>::new("SELECT COUNT(*) FROM audit_logs");
    push_filters(&mut qb, q);
    qb
}

fn build_logs_query(q: &LogsQuery) -> QueryBuilder<'_, Postgres> {
    let mut qb = QueryBuilder::<Postgres>::new(
        "SELECT id, occurred_at, category, event_type, severity, actor_user_id, actor_npub,
                actor_role, message, details
         FROM audit_logs",
    );
    push_filters(&mut qb, q);
    qb.push(" ORDER BY occurred_at DESC LIMIT ")
        .push_bind(q.limit)
        .push(" OFFSET ")
        .push_bind(q.offset);
    qb
}

/// GET /api/audit_logs?category=...&severity=...&limit=...&offset=... -- one page of the
/// Server Logs list, newest first, with the total matching the filters.
pub async fn list_audit_logs(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse, ApiError> {
    require_tab_access(&req, TAB_LOGS)?;

    let logs_query = parse_logs_query(&query);
    let items = build_logs_query(&logs_query)
        .build_query_as::<AuditLogItem>()
        .fetch_all(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "[AUDIT] failed to list audit logs");
            ApiError::Db(e)
        })?;
    let total = build_count_query(&logs_query)
        .build_query_scalar::<i64>()
        .fetch_one(pool.get_ref())
        .await
        .map_err(|e| {
            error!(error = ?e, "[AUDIT] failed to count audit logs");
            ApiError::Db(e)
        })?;

    Ok(HttpResponse::Ok().json(AuditLogPage { items, total }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn parse(pairs: &[(&str, &str)]) -> LogsQuery {
        let query: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        parse_logs_query(&query)
    }

    fn sql_for(pairs: &[(&str, &str)]) -> String {
        build_logs_query(&parse(pairs)).sql().to_string()
    }

    #[test]
    fn no_filter_means_no_where_clause() {
        let sql = sql_for(&[]);
        assert!(!sql.contains("WHERE"), "{sql}");
        assert!(
            sql.ends_with("ORDER BY occurred_at DESC LIMIT $1 OFFSET $2"),
            "{sql}"
        );
    }

    // A plain `category = $1` is what lets every plan, generic ones included, walk
    // idx_audit_logs_category_occurred_at; `$1 IS NULL OR category = $1` can't use it.
    #[test]
    fn a_category_alone_filters_on_category_only() {
        let sql = sql_for(&[("category", "badge")]);
        assert!(sql.contains("WHERE category = $1 ORDER BY"), "{sql}");
        assert!(!sql.contains("severity ="), "{sql}");
        assert!(!sql.contains("IS NULL"), "{sql}");
    }

    #[test]
    fn a_severity_alone_filters_on_severity_only() {
        let sql = sql_for(&[("severity", "error")]);
        assert!(sql.contains("WHERE severity = $1 ORDER BY"), "{sql}");
        assert!(!sql.contains("category ="), "{sql}");
    }

    #[test]
    fn both_filters_are_joined_with_and() {
        let sql = sql_for(&[("category", "auth"), ("severity", "warning")]);
        assert!(
            sql.contains("WHERE category = $1 AND severity = $2 ORDER BY"),
            "{sql}"
        );
        assert!(sql.ends_with("LIMIT $3 OFFSET $4"), "{sql}");
    }

    // The pager's page count comes from this total, so it must filter exactly like the rows.
    #[test]
    fn the_count_filters_like_the_list_and_does_not_page() {
        for pairs in [
            &[][..],
            &[("category", "badge")][..],
            &[("category", "auth"), ("severity", "warning")][..],
        ] {
            let q = parse(pairs);
            let count = build_count_query(&q).sql().to_string();
            let list = build_logs_query(&q).sql().to_string();
            assert!(
                count.starts_with("SELECT COUNT(*) FROM audit_logs"),
                "{count}"
            );
            assert!(!count.contains("ORDER BY"), "{count}");
            assert!(!count.contains("LIMIT"), "{count}");
            let where_of = |sql: &str| {
                sql.find(" WHERE ")
                    .map(|i| sql[i..].split(" ORDER BY").next().unwrap().to_string())
            };
            assert_eq!(where_of(&count), where_of(&list), "{count} vs {list}");
        }
    }

    #[test]
    fn a_blank_filter_is_no_filter() {
        let q = parse(&[("category", ""), ("severity", "")]);
        assert_eq!(q.category, None);
        assert_eq!(q.severity, None);
    }

    #[test]
    fn page_size_defaults_to_50_and_is_capped_at_200() {
        assert_eq!(parse(&[]).limit, 50);
        assert_eq!(parse(&[("limit", "1000")]).limit, 200);
        assert_eq!(parse(&[("limit", "0")]).limit, 1);
        assert_eq!(parse(&[("limit", "abc")]).limit, 50);
    }

    #[test]
    fn a_negative_or_missing_offset_starts_at_the_top() {
        assert_eq!(parse(&[]).offset, 0);
        assert_eq!(parse(&[("offset", "-5")]).offset, 0);
        assert_eq!(parse(&[("offset", "100")]).offset, 100);
    }
}
