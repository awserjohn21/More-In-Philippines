//! DTO for `POST /api/host/organization/directory/republish`.

use serde::Serialize;

/// `POST /api/host/organization/directory/republish` response.
#[derive(Debug, Serialize)]
pub struct RepublishHostOrgDirectoryResponse {
    pub event_id: String,
}
