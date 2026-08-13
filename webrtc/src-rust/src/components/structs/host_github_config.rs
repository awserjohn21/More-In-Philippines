//! Request/response shapes for the Host's own GitHub integration config
//! (`host_github_config`, singleton row). See `api::host_github_config` and
//! `services::host_github_config_cache`.

use serde::{Deserialize, Serialize};

/// `GET /api/superadmin/host_github_config` response. Never carries the token itself --
/// `configured` is a computed boolean, same pattern as `btcpay_configured` in
/// `database_admin.rs`.
#[derive(Debug, Serialize)]
pub struct HostGithubConfigResponse {
    pub repo_url: Option<String>,
    pub configured: bool,
}

/// `PUT /api/superadmin/host_github_config` body. Both fields optional -- an omitted field
/// leaves the stored value unchanged (COALESCE at the query layer), matching the convention
/// `database_admin.rs`'s BTCPay settings update already uses. An empty string clears the
/// corresponding stored value.
#[derive(Debug, Deserialize)]
pub struct UpdateHostGithubConfigRequest {
    pub repo_url: Option<String>,
    pub api_token: Option<String>,
}
