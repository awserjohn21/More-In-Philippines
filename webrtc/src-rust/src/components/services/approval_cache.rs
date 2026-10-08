//! Per-process cache of approved-lawyer user ids.
//!
//! Approval is no longer terminal: it lapses after the renewal window without a signed-challenge
//! login. Entries are removed by the renewal worker on expiry (and by revocation later), so a
//! cached `true` only outlives the window by up to one worker poll. Single backend replica
//! assumed; a second replica would need its own eviction. Only `true` results are cached.
//!
//! Backed by `RwLock` rather than `Mutex`: this is checked on nearly every guarded request
//! (calendar polling, every chat send) but written to only on approval or expiry,
//! so concurrent readers should never block each other — only the rare write does.

use std::collections::HashSet;
use std::sync::RwLock;

pub struct ApprovalCache {
    approved: RwLock<HashSet<i32>>,
}

impl ApprovalCache {
    pub fn new() -> Self {
        Self {
            approved: RwLock::new(HashSet::new()),
        }
    }

    /// `true` means "known approved". `false` means "unknown" (never seen approved
    /// here yet) — callers must still check the DB in that case.
    pub fn is_approved(&self, user_id: i32) -> bool {
        let approved = self.approved.read().unwrap_or_else(|p| p.into_inner());
        approved.contains(&user_id)
    }

    pub fn mark_approved(&self, user_id: i32) {
        let mut approved = self.approved.write().unwrap_or_else(|p| p.into_inner());
        approved.insert(user_id);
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
