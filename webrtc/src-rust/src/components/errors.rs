//! Unified handler error type. See `.github/instructions/error-handling.instructions.md`
//! for the required `{ "error", "code", "details" }` response contract.

use actix_web::{http::StatusCode, HttpResponse, ResponseError};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ApiError {
    #[error("Database error")]
    Db(#[from] sqlx::Error),

    #[error("{0}")]
    Unauthorized(String),

    /// Nostr challenge-response login: no matching (or expired) challenge for this npub.
    #[error("{0}")]
    ChallengeNotFound(String),

    /// Nostr challenge-response login: challenge value did not match what was issued.
    #[error("{0}")]
    ChallengeMismatch(String),

    /// Nostr challenge-response login: signature failed verification against the pubkey.
    #[error("{0}")]
    InvalidSignature(String),

    #[error("{0}")]
    Forbidden(String),

    /// Caller has the "lawyer" role but their account isn't Super-Admin-approved yet
    /// (still `pending` or `rejected`) — distinct from a generic Forbidden so the
    /// frontend can branch on it specifically.
    #[error("{0}")]
    LawyerNotApproved(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    BadRequest(String),

    /// Nostr npub failed bech32/format validation.
    #[error("{0}")]
    InvalidNpub(String),

    #[error("{0}")]
    Conflict(String),

    /// A resource that used to be actionable no longer is (e.g. an invite that
    /// was already redeemed, revoked, or expired) — distinct from a generic
    /// Conflict because there's no retry that would ever succeed.
    #[error("{0}")]
    InviteNotPending(String),

    #[error("{0}")]
    ConflictWithCode(String, &'static str),

    #[error("{0}")]
    Unprocessable(String),

    #[error("{0}")]
    RateLimited(String),

    #[error("{0}")]
    Upstream(String),

    #[error("{0}")]
    Internal(String),

    #[error("No Challenge found or expired")]
    ChallengeNotFound,

    #[error("Challenge mismatch")]
    ChallengeMismatch,

    #[error("Invalid signature")]
    InvalidSignature,

    #[error("Not a super admin")]
    NotSuperAdmin,

    #[error("Token creation failed: {0}")]
    TokenCreation(String),
}

impl ResponseError for ApiError {
    fn status_code(&self) -> StatusCode {
        match self {
            ApiError::Db(_) | ApiError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
            ApiError::Unauthorized(_)
            | ApiError::ChallengeNotFound(_)
            | ApiError::ChallengeMismatch(_)
            | ApiError::InvalidSignature(_) => StatusCode::UNAUTHORIZED,
            ApiError::Forbidden(_) | ApiError::LawyerNotApproved(_) => StatusCode::FORBIDDEN,
            ApiError::NotFound(_) => StatusCode::NOT_FOUND,
            ApiError::BadRequest(_) | ApiError::InvalidNpub(_) => StatusCode::BAD_REQUEST,
            ApiError::Conflict(_) => StatusCode::CONFLICT,
            ApiError::InviteNotPending(_) => StatusCode::GONE,
            ApiError::Unprocessable(_) => StatusCode::UNPROCESSABLE_ENTITY,
            ApiError::RateLimited(_) => StatusCode::TOO_MANY_REQUESTS,
            ApiError::Upstream(_) => StatusCode::BAD_GATEWAY,
            ApiError::NotSuperAdmin => StatusCode::FORBIDDEN,
            ApiError::TokenCreation(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    fn error_response(&self) -> HttpResponse {
        let code = match self {
            ApiError::Db(_) => "DB_ERROR",
            ApiError::Unauthorized(_) => "UNAUTHORIZED",
            ApiError::ChallengeNotFound(_) => "CHALLENGE_NOT_FOUND",
            ApiError::ChallengeMismatch(_) => "CHALLENGE_MISMATCH",
            ApiError::InvalidSignature(_) => "INVALID_SIGNATURE",
            ApiError::Forbidden(_) => "FORBIDDEN",
            ApiError::LawyerNotApproved(_) => "LAWYER_NOT_APPROVED",
            ApiError::NotFound(_) => "NOT_FOUND",
            ApiError::BadRequest(_) => "INVALID_INPUT",
            ApiError::InvalidNpub(_) => "INVALID_NPUB",
            ApiError::Conflict(_) => "CONFLICT",
            ApiError::InviteNotPending(_) => "INVITE_NOT_PENDING",
            ApiError::Unprocessable(_) => "UNPROCESSABLE",
            ApiError::RateLimited(_) => "RATE_LIMITED",
            ApiError::Upstream(_) => "UPSTREAM_ERROR",
            ApiError::Internal(_) => "INTERNAL_ERROR",
            ApiError::ChallengeNotFound => "CHALLENGE_NOT_FOUND",
            ApiError::ChallengeMismatch => "CHALLENGE_MISMATCH",
            ApiError::InvalidSignature => "INVALID_SIGNATURE",
            ApiError::NotSuperAdmin => "NOT_SUPER_ADMIN",
            ApiError::TokenCreation(_) => "TOKEN_CREATION_FAILED",
        };

        // Never leak raw DB/internal error text to the client — log it, return a generic message.
        let message = match self {
            ApiError::Db(e) => {
                tracing::error!(err = ?e, "database error");
                "Internal server error".to_string()
            }
            ApiError::Internal(msg) => {
                tracing::error!(msg = %msg, "internal error");
                "Internal server error".to_string()
            }
            ApiError::TokenCreation(msg) => {
                tracing::error!(msg = %msg, "token creation error");
                "Failed to create token".to_string()
            }
            other => other.to_string(),
        };

        HttpResponse::build(self.status_code()).json(serde_json::json!({
            "error": message,
            "code": code,
        }))
    }
}
