//! DTO for `POST /api/host/organization/directory/republish`.

use serde::Serialize;

/// `POST /api/host/organization/directory/republish` response: the id of the registration event
/// this Host just published.
#[derive(Debug, Serialize)]
pub struct RepublishHostOrgDirectoryResponse {
    pub event_id: String,
}
