//! DTO for `POST /api/superadmin/host_group/directory/republish`.

use serde::Serialize;

/// `POST /api/superadmin/host_group/directory/republish` response.
#[derive(Debug, Serialize)]
pub struct RepublishHostOrgDirectoryResponse {
    pub event_id: String,
}
