//! Short-TTL cache for "is this user id an approved lawyer?", keyed by `user_id`.
//!
//! `require_approved_lawyer_role` and the chat access guard (`chat_auth::chat_access_allowed`)
//! run this check on every guarded request — hot paths like calendar polling and each chat
//! send — which without a cache means a DB round-trip per call. A short TTL bounds how stale
//! a cached `true` can be after a Super Admin rejects/revokes a lawyer, while eliminating the
//! round-trip for the common case of many requests from the same user in quick succession.
//! `approve_lawyer`/`reject_lawyer` also proactively invalidate the affected user's entry so
//! a revocation does not have to wait out the TTL.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub struct ApprovalCache {
    ttl: Duration,
    entries: Mutex<HashMap<i32, (bool, Instant)>>,
}

impl ApprovalCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// Returns the cached value if present and still within the TTL, else `None`.
    pub fn get(&self, user_id: i32) -> Option<bool> {
        let entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        entries.get(&user_id).and_then(|(value, cached_at)| {
            if cached_at.elapsed() < self.ttl {
                Some(*value)
            } else {
                None
            }
        })
    }

    pub fn set(&self, user_id: i32, value: bool) {
        let mut entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        entries.insert(user_id, (value, Instant::now()));
    }

    /// Drops any cached entry for `user_id`, forcing the next check to hit the DB.
    /// Called on approval/rejection so a revocation is never masked by a stale `true`
    /// for the remainder of the TTL window.
    pub fn invalidate(&self, user_id: i32) {
        let mut entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        entries.remove(&user_id);
    }
}
