use serde::{Deserialize, Serialize};

/// JWT token kind: access (short-lived) or refresh (long-lived, stored in DB).
#[derive(Debug)]
pub enum TokenType {
    /// Access token for short-term authorization (e.g., set to expire in 15m)
    Access,
    /// Refresh token for long-term session persistence (e.g., set to expire in 7d)
    Refresh,
}
