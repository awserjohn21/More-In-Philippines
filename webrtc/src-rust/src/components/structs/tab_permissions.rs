//! Host-editable persona -> dashboard tab visibility matrix. UI-visibility only -- every
//! underlying data endpoint keeps its own independent role guard, so this data never grants
//! access by itself. See `api::tab_permissions` and
//! `db/migrations/013_persona_tab_permissions.sql`.

use serde::{Deserialize, Serialize};

/// Fixed, code-defined universe of dashboard tab keys. The DB stores `enabled` per
/// (role, tab_key); the set of valid keys itself is not admin-editable.
pub const VALID_TAB_KEYS: &[&str] = &[
    "lawyers",
    "certifications",
    "tickets",
    "schedule",
    "techadmin_calendar",
    "accounts",
    "logs",
    "lawyer_cleanup",
    "tab_permissions",
];

/// Roles the tab matrix applies to.
pub const VALID_TAB_ROLES: &[&str] = &["super_admin", "tech_admin", "paralegal"];

/// One row in the full matrix, as returned by `GET /api/superadmin/tab_permissions`.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct TabPermissionRow {
    pub role: String,
    pub tab_key: String,
    pub enabled: bool,
}

/// One row of the bulk upsert body for `PUT /api/superadmin/tab_permissions`.
#[derive(Debug, Deserialize)]
pub struct TabPermissionUpdate {
    pub role: String,
    pub tab_key: String,
    pub enabled: bool,
}

#[derive(Debug, Deserialize)]
pub struct UpdateTabPermissionsRequest {
    pub updates: Vec<TabPermissionUpdate>,
}