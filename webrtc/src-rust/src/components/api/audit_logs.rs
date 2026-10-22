//! GET /api/audit_logs -- paginated, filterable read path for the structured audit log.
//! Gated by the `logs` tab authorization matrix (bounded by the super_admin/paralegal
//! ceiling), not a hardcoded role check -- see `authentication::tab_guard`.

use std::collections::BTreeMap;

use actix_web::{web, HttpRequest, HttpResponse};
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Postgres, QueryBuilder};
use tracing::error;

use crate::components::authentication::tab_guard::require_tab_access;
use crate::components::errors::ApiError;
use crate::components::structs::audit_log::{AuditLogCounts, AuditLogItem, AuditLogPage};
use crate::components::structs::tab_permissions::TAB_LOGS;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;
const MAX_SEARCH_CHARS: usize = 100;

struct LogsQuery {
    category: Option<String>,
    severity: Option<String>,
    /// `ILIKE` pattern, wildcards in the typed text already escaped.
    search: Option<String>,
    from: Option<DateTime<Utc>>,
    limit: i64,
    offset: i64,
}

/// The two filters the Server Logs pills and severity menu show counts for.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Facet {
    Category,
    Severity,
}

/// Trimmed, capped, and `%` / `_` / `\` escaped so they match themselves, not anything.
fn search_pattern(raw: &str) -> Option<String> {
    let text: String = raw.trim().chars().take(MAX_SEARCH_CHARS).collect();
    if text.is_empty() {
        return None;
    }
    let escaped = text
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    Some(format!("%{escaped}%"))
}

/// Blank filters mean "all"; the page size is clamped to 1..=MAX_LIMIT; `from` must be an
/// RFC 3339 timestamp (the browser sends its own midnight for "Today").
fn parse_logs_query(
    query: &std::collections::HashMap<String, String>,
) -> Result<LogsQuery, ApiError> {
    let filter = |key: &str| query.get(key).filter(|s| !s.is_empty()).cloned();
    let from = match query.get("from").filter(|s| !s.is_empty()) {
        None => None,
        Some(raw) => Some(
            DateTime::parse_from_rfc3339(raw)
                .map_err(|_| ApiError::BadRequest("from must be an RFC 3339 timestamp".into()))?
                .with_timezone(&Utc),
        ),
    };
    Ok(LogsQuery {
        category: filter("category"),
        severity: filter("severity"),
        search: query.get("q").and_then(|q| search_pattern(q)),
        from,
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
    })
}

/// Only the filters actually sent reach the SQL. Written as `$1 IS NULL OR category = $1`,
/// the condition can't use idx_audit_logs_category_occurred_at once Postgres switches the
/// prepared statement to a generic plan, which it does after a few runs on a connection.
/// `skip` leaves one facet out, for counting that facet's own values.
fn push_filters<'a>(qb: &mut QueryBuilder<'a, Postgres>, q: &'a LogsQuery, skip: Option<Facet>) {
    let mut joiner = " WHERE ";
    if skip != Some(Facet::Category) {
        if let Some(category) = &q.category {
            qb.push(joiner).push("category = ").push_bind(category);
            joiner = " AND ";
        }
    }
    if skip != Some(Facet::Severity) {
        if let Some(severity) = &q.severity {
            qb.push(joiner).push("severity = ").push_bind(severity);
            joiner = " AND ";
        }
    }
    if let Some(pattern) = &q.search {
        qb.push(joiner)
            .push("(actor_npub ILIKE ")
            .push_bind(pattern)
            .push(" OR actor_role ILIKE ")
            .push_bind(pattern)
            .push(" OR message ILIKE ")
            .push_bind(pattern)
            .push(" OR event_type ILIKE ")
            .push_bind(pattern)
            .push(")");
        joiner = " AND ";
    }
    if let Some(from) = q.from {
        qb.push(joiner).push("occurred_at >= ").push_bind(from);
    }
}

fn build_count_query(q: &LogsQuery) -> QueryBuilder<'_, Postgres> {
    let mut qb = QueryBuilder::<Postgres>::new("SELECT COUNT(*) FROM audit_logs");
    push_filters(&mut qb, q, None);
    qb
}

fn build_facet_counts_query(q: &LogsQuery, facet: Facet) -> QueryBuilder<'_, Postgres> {
    let column = match facet {
        Facet::Category => "category",
        Facet::Severity => "severity",
    };
    let mut qb = QueryBuilder::<Postgres>::new(format!(
        "SELECT {column} AS key, COUNT(*) AS n FROM audit_logs"
    ));
    push_filters(&mut qb, q, Some(facet));
    qb.push(format!(" GROUP BY {column}"));
    qb
}

fn build_logs_query(q: &LogsQuery) -> QueryBuilder<'_, Postgres> {
    let mut qb = QueryBuilder::<Postgres>::new(
        "SELECT id, occurred_at, category, event_type, severity, actor_user_id, actor_npub,
                actor_role, message, details
         FROM audit_logs",
    );
    push_filters(&mut qb, q, None);
    qb.push(" ORDER BY occurred_at DESC LIMIT ")
        .push_bind(q.limit)
        .push(" OFFSET ")
        .push_bind(q.offset);
    qb
}

async fn facet_counts(
    pool: &PgPool,
    q: &LogsQuery,
    facet: Facet,
) -> Result<BTreeMap<String, i64>, ApiError> {
    let rows = build_facet_counts_query(q, facet)
        .build_query_as::<(String, i64)>()
        .fetch_all(pool)
        .await
        .map_err(|e| {
            error!(error = ?e, "[AUDIT] failed to count audit logs by filter");
            ApiError::Db(e)
        })?;
    Ok(rows.into_iter().collect())
}

/// GET /api/audit_logs?category=&severity=&q=&from=&limit=&offset= -- one page of the Server
/// Logs list, newest first, with the total matching the filters and per-category and
/// per-severity counts for the pills and severity menu. When it goes wrong the Host sees
/// "Could not load server logs", a filter that shows nothing, or counts that don't add up.
pub async fn list_audit_logs(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse, ApiError> {
    require_tab_access(&req, TAB_LOGS)?;

    let logs_query = parse_logs_query(&query)?;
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
    let counts = AuditLogCounts {
        category: facet_counts(pool.get_ref(), &logs_query, Facet::Category).await?,
        severity: facet_counts(pool.get_ref(), &logs_query, Facet::Severity).await?,
    };

    Ok(HttpResponse::Ok().json(AuditLogPage {
        items,
        total,
        counts,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn try_parse(pairs: &[(&str, &str)]) -> Result<LogsQuery, ApiError> {
        let query: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        parse_logs_query(&query)
    }

    fn parse(pairs: &[(&str, &str)]) -> LogsQuery {
        try_parse(pairs).unwrap()
    }

    fn sql_for(pairs: &[(&str, &str)]) -> String {
        build_logs_query(&parse(pairs)).sql().to_string()
    }

    #[test]
    fn search_is_trimmed_capped_and_its_wildcards_match_literally() {
        assert_eq!(parse(&[("q", "   ")]).search, None);
        assert_eq!(
            parse(&[("q", "  50%_off\\ ")]).search.as_deref(),
            Some("%50\\%\\_off\\\\%")
        );
        let long = "a".repeat(150);
        assert_eq!(
            parse(&[("q", long.as_str())]).search.unwrap().len(),
            100 + 2
        );
    }

    #[test]
    fn search_looks_in_the_npub_role_message_and_event() {
        let sql = sql_for(&[("q", "npub1abc")]);
        assert!(
            sql.contains("WHERE (actor_npub ILIKE $1 OR actor_role ILIKE $2 OR message ILIKE $3 OR event_type ILIKE $4) ORDER BY"),
            "{sql}"
        );
    }

    #[test]
    fn from_is_a_timestamp_or_a_bad_request() {
        assert!(matches!(
            try_parse(&[("from", "last week")]),
            Err(ApiError::BadRequest(_))
        ));
        let sql = sql_for(&[("category", "auth"), ("from", "2026-10-15T00:00:00+08:00")]);
        assert!(
            sql.contains("WHERE category = $1 AND occurred_at >= $2 ORDER BY"),
            "{sql}"
        );
    }

    // A pill's count must not depend on that pill being chosen: each facet is counted under
    // every other filter but its own.
    #[test]
    fn each_facet_is_counted_under_every_filter_but_its_own() {
        let q = parse(&[("category", "auth"), ("severity", "warning"), ("q", "x")]);
        let by_category = build_facet_counts_query(&q, Facet::Category)
            .sql()
            .to_string();
        assert!(
            by_category.starts_with("SELECT category AS key, COUNT(*) AS n FROM audit_logs"),
            "{by_category}"
        );
        assert!(by_category.contains("severity = "), "{by_category}");
        assert!(!by_category.contains("category = "), "{by_category}");
        assert!(by_category.ends_with("GROUP BY category"), "{by_category}");

        let by_severity = build_facet_counts_query(&q, Facet::Severity)
            .sql()
            .to_string();
        assert!(by_severity.contains("category = "), "{by_severity}");
        assert!(!by_severity.contains("severity = "), "{by_severity}");
        assert!(by_severity.ends_with("GROUP BY severity"), "{by_severity}");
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
