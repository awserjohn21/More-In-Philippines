//! Per-process cache of approved-lawyer user ids.
//!
//! Approval is no longer terminal: it lapses after the renewal window and can be revoked. Each
//! cached `true` expires after `TTL` and is then re-checked against the DB, so the cache never
//! outlives the DB by more than that, whatever the workers do. Revocation and the renewal worker
//! also evict entries at once. Only `true` results are cached.
//!
//! Backed by `RwLock` rather than `Mutex`: this is checked on nearly every guarded request
//! (calendar polling, every chat send) but written to rarely, so readers never block each other.

use std::collections::HashMap;
use std::sync::RwLock;
use std::time::{Duration, Instant};

const TTL: Duration = Duration::from_secs(5 * 60);

pub struct ApprovalCache {
    approved: RwLock<HashMap<i32, Instant>>,
    ttl: Duration,
}

impl ApprovalCache {
    pub fn new() -> Self {
        Self::with_ttl(TTL)
    }

    fn with_ttl(ttl: Duration) -> Self {
        Self {
            approved: RwLock::new(HashMap::new()),
            ttl,
        }
    }

    /// `true` means "known approved within the TTL". `false` means "unknown" — callers must
    /// still check the DB in that case.
    pub fn is_approved(&self, user_id: i32) -> bool {
        let approved = self.approved.read().unwrap_or_else(|p| p.into_inner());
        approved
            .get(&user_id)
            .is_some_and(|at| at.elapsed() < self.ttl)
    }

    pub fn mark_approved(&self, user_id: i32) {
        let mut approved = self.approved.write().unwrap_or_else(|p| p.into_inner());
        approved.insert(user_id, Instant::now());
    }

    pub fn remove(&self, user_id: i32) {
        let mut approved = self.approved.write().unwrap_or_else(|p| p.into_inner());
        approved.remove(&user_id);
    }
}

impl Default for ApprovalCache {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entries_expire_and_can_be_removed() {
        let cache = ApprovalCache::new();
        cache.mark_approved(1);
        assert!(cache.is_approved(1));
        cache.remove(1);
        assert!(!cache.is_approved(1));

        let expired = ApprovalCache::with_ttl(Duration::ZERO);
        expired.mark_approved(2);
        assert!(!expired.is_approved(2));
    }
}
