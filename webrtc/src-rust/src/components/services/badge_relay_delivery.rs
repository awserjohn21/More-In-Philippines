//! What each relay answered when a lawyer's verified badge was published, and when to try a
//! relay that missed it again. A relay that keeps refusing ends as "partial" and the Host sees it
//! counted. This runs in the background after a lawyer is approved or claims an account; the
//! symptom is "my badge shows on some apps but not others".

use std::collections::{HashMap, HashSet};

use sqlx::PgPool;

#[derive(Debug, Clone, PartialEq)]
pub struct RelayResult {
    pub relay_url: String,
    pub accepted: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelayState {
    Delivered,
    Retry { attempts: i32, backoff_secs: i64 },
    Partial { attempts: i32 },
}

/// One result per configured relay, in configured order. A relay in neither set never got the
/// event (it was not connected).
pub fn relay_results(
    configured: &[String],
    success: &HashSet<String>,
    failed: &HashMap<String, Option<String>>,
) -> Vec<RelayResult> {
    let find = |url: &str| relay_key(url);
    let ok: HashSet<String> = success.iter().map(|u| find(u)).collect();
    let errs: HashMap<String, Option<String>> =
        failed.iter().map(|(u, e)| (find(u), e.clone())).collect();
    configured
        .iter()
        .map(|url| {
            let key = find(url);
            let accepted = ok.contains(&key);
            let error = if accepted {
                None
            } else {
                Some(
                    errs.get(&key)
                        .cloned()
                        .flatten()
                        .unwrap_or_else(|| "not connected".into()),
                )
            };
            RelayResult {
                relay_url: url.clone(),
                accepted,
                error,
            }
        })
        .collect()
}

/// The configured URL is stored as written (readers match it exactly); only the comparison with
/// the pool's parsed URLs ignores the trailing slash and case.
fn relay_key(url: &str) -> String {
    url.trim().trim_end_matches('/').to_ascii_lowercase()
}

const FIRST_RETRY_SECS: i64 = 60;
const MAX_RETRY_SECS: i64 = 3_600;

/// The state after one more try. `prev_attempts` counts misses since the last full publish.
pub fn next_state(prev_attempts: i32, accepted: bool, max_attempts: i32) -> RelayState {
    if accepted {
        return RelayState::Delivered;
    }
    let attempts = prev_attempts.max(0) + 1;
    if attempts >= max_attempts {
        return RelayState::Partial { attempts };
    }
    let backoff_secs = FIRST_RETRY_SECS
        .saturating_mul(1i64 << (attempts - 1).clamp(0, 20))
        .min(MAX_RETRY_SECS);
    RelayState::Retry {
        attempts,
        backoff_secs,
    }
}

/// Writes one relay's new state. A full publish starts every relay from zero attempts.
pub async fn record_relay(
    pool: &PgPool,
    badge_id: i64,
    relay_url: &str,
    state: RelayState,
    error: Option<&str>,
) -> Result<(), sqlx::Error> {
    let (status, attempts, backoff) = match state {
        RelayState::Delivered => ("delivered", 0, 0),
        RelayState::Retry {
            attempts,
            backoff_secs,
        } => ("pending", attempts, backoff_secs),
        RelayState::Partial { attempts } => ("partial", attempts, 0),
    };
    let error: Option<String> = error.map(|e| e.chars().take(500).collect());
    sqlx::query(
        "INSERT INTO account_badge_relay_deliveries
             (badge_id, relay_url, status, attempts, last_error, next_attempt_at, delivered_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6),
                 CASE WHEN $3 = 'delivered' THEN now() END)
         ON CONFLICT (badge_id, relay_url) DO UPDATE SET
             status = EXCLUDED.status, attempts = EXCLUDED.attempts,
             last_error = EXCLUDED.last_error, next_attempt_at = EXCLUDED.next_attempt_at,
             delivered_at = COALESCE(EXCLUDED.delivered_at, account_badge_relay_deliveries.delivered_at)",
    )
    .bind(badge_id)
    .bind(relay_url)
    .bind(status)
    .bind(attempts)
    .bind(error)
    .bind(backoff as f64)
    .execute(pool)
    .await?;
    Ok(())
}

/// Records a full publish: accepted relays delivered, the rest due for a retry.
pub async fn record_full_publish(
    pool: &PgPool,
    badge_id: i64,
    results: &[RelayResult],
    max_attempts: i32,
) -> Result<(), sqlx::Error> {
    for r in results {
        let state = next_state(0, r.accepted, max_attempts);
        record_relay(pool, badge_id, &r.relay_url, state, r.error.as_deref()).await?;
    }
    Ok(())
}

/// A relay retry that is due, with what is needed to rebuild the badge.
#[derive(Debug, sqlx::FromRow)]
pub struct DueRetry {
    pub badge_id: i64,
    pub relay_url: String,
    pub attempts: i32,
    pub npub: String,
    pub revoked: bool,
    pub retired: bool,
    pub retired_reviewed_hash: Option<String>,
}

/// Claims due retries of badges already delivered somewhere. A badge waiting for its own
/// publish (new, renewed or revoked) is skipped: that publish resends to every relay anyway.
/// There is no in-flight state, so a claim pushes `next_attempt_at` ahead as a lease; a crash
/// mid-send only delays that relay.
pub async fn claim_due_retries(pool: &PgPool, limit: i64) -> Result<Vec<DueRetry>, sqlx::Error> {
    sqlx::query_as(
        "WITH due AS (
             SELECT d.badge_id, d.relay_url FROM account_badge_relay_deliveries d
             JOIN account_badges b ON b.id = d.badge_id
             WHERE d.status = 'pending' AND d.next_attempt_at <= now()
               AND b.nostr_delivery_status = 'delivered'
             ORDER BY d.next_attempt_at
             LIMIT $1
             FOR UPDATE OF d SKIP LOCKED),
         claimed AS (
             UPDATE account_badge_relay_deliveries d
             SET next_attempt_at = now() + interval '10 minutes'
             FROM due WHERE d.badge_id = due.badge_id AND d.relay_url = due.relay_url
             RETURNING d.badge_id, d.relay_url, d.attempts)
         SELECT c.badge_id, c.relay_url, c.attempts,
                COALESCE(b.retired_npub, b.npub) AS npub,
                b.revoked_at IS NOT NULL AS revoked,
                b.retired_npub IS NOT NULL AS retired,
                b.retired_reviewed_hash
         FROM claimed c JOIN account_badges b ON b.id = c.badge_id",
    )
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// Holds the one relay connection a drain of the outbox reuses; dropped when the queue is empty.
pub struct ClientSlot<C> {
    client: Option<C>,
}

impl<C> Default for ClientSlot<C> {
    fn default() -> Self {
        Self { client: None }
    }
}

impl<C> ClientSlot<C> {
    /// The held client, making one with `make` if there is none. `true` when it was just made,
    /// so the caller connects it.
    pub fn ensure(&mut self, make: impl FnOnce() -> C) -> (&C, bool) {
        let fresh = self.client.is_none();
        (self.client.get_or_insert_with(make), fresh)
    }

    pub fn is_empty(&self) -> bool {
        self.client.is_none()
    }

    pub fn get(&self) -> Option<&C> {
        self.client.as_ref()
    }

    pub fn take(&mut self) -> Option<C> {
        self.client.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn outbox_records_each_relay_result() {
        let configured = s(&["wss://a.example", "wss://b.example/", "wss://c.example"]);
        // The relay pool reports parsed URLs, which carry a trailing slash.
        let success: HashSet<String> = ["wss://a.example/".to_string()].into();
        let failed: HashMap<String, Option<String>> = [(
            "wss://b.example/".to_string(),
            Some("blocked: too large".to_string()),
        )]
        .into();
        let r = relay_results(&configured, &success, &failed);
        assert_eq!(r.len(), 3);
        assert_eq!(
            r[0],
            RelayResult {
                relay_url: "wss://a.example".into(),
                accepted: true,
                error: None
            }
        );
        assert_eq!(r[1].relay_url, "wss://b.example/");
        assert!(!r[1].accepted);
        assert_eq!(r[1].error.as_deref(), Some("blocked: too large"));
        assert_eq!(
            (r[2].accepted, r[2].error.as_deref()),
            (false, Some("not connected"))
        );
    }

    #[test]
    fn outbox_retries_only_missed_relays() {
        assert_eq!(next_state(0, true, 8), RelayState::Delivered);
        assert_eq!(next_state(5, true, 8), RelayState::Delivered);
        match next_state(0, false, 8) {
            RelayState::Retry {
                attempts,
                backoff_secs,
            } => {
                assert_eq!(attempts, 1);
                assert!(backoff_secs > 0);
            }
            other => panic!("{other:?}"),
        }
        match (next_state(2, false, 8), next_state(6, false, 8)) {
            (
                RelayState::Retry {
                    backoff_secs: early,
                    ..
                },
                RelayState::Retry {
                    backoff_secs: late, ..
                },
            ) => {
                assert!(late > early, "backoff grows")
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn outbox_marks_partial_after_max_attempts() {
        assert_eq!(next_state(7, false, 8), RelayState::Partial { attempts: 8 });
        assert_eq!(
            next_state(9, false, 8),
            RelayState::Partial { attempts: 10 }
        );
    }

    #[test]
    fn outbox_reuses_one_client_per_drain() {
        let mut made = 0;
        let mut slot = ClientSlot::default();
        for i in 0..5 {
            let (c, fresh) = slot.ensure(|| {
                made += 1;
                made
            });
            assert_eq!(*c, 1);
            assert_eq!(fresh, i == 0);
        }
        assert_eq!(slot.take(), Some(1));
        assert_eq!(slot.take(), None);
        let (c, fresh) = slot.ensure(|| 2);
        assert_eq!((*c, fresh), (2, true), "a new drain connects again");
    }
}
