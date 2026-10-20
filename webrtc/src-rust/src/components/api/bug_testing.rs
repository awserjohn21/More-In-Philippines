//! Lets the Host make the server fail on purpose, so the "[bug]" log line and the error page can
//! be seen working without waiting for a real fault.
//!
//! This runs when the Host presses the server-error button on the bug testing page. If it is not
//! doing its job the symptoms are: the button reports no error (the route is missing or the
//! caller is not the Host), or the error appears on screen but no "[bug]" line shows up in the
//! server log or in Cloud Logging.

use crate::components::errors::ApiError;
use actix_web::HttpResponse;

/// Fails with a server error the same way a real unexpected fault does, so it is logged with the
/// "[bug]" tag and the caller sees only the generic message. Host only; the route carries the guard.
pub async fn simulate_server_error() -> Result<HttpResponse, ApiError> {
    Err(ApiError::Internal(
        "simulated by the Host from the bug testing page".into(),
    ))
}
