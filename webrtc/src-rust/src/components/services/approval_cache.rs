//! Permanent, insert-only cache of approved-lawyer user ids.
//!
//! `approve_lawyer`/`reject_lawyer` (see `api/lawyer_onboarding.rs`) enforce that
//! `approval_status` can never move back to `rejected` once it reaches `approved` — so a
//! positive result here can never go stale and needs no TTL or invalidation. Only `true`
//! results are cached; a pending/rejected lawyer still hits the DB on every check until the
//! moment they're approved, at which point `mark_approved` inserts them once and for all.
//!
//! Backed by `RwLock` rather than `Mutex`: this is checked on nearly every guarded request
//! (calendar polling, every chat send) but written to only when a lawyer is newly approved,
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
}

impl Default for ApprovalCache {
    fn default() -> Self {
        Self::new()
    }
}
