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

    #[error("{0}")]
    Forbidden(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    BadRequest(String),

    #[error("{0}")]
    Conflict(String),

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

    /// Carries a bespoke machine-readable `code` alongside the status. The variants above
    /// derive their code from the variant name, which is fine for generic failures but too
    /// coarse when the frontend has to branch on *why* (e.g. a 409 that means "deactivate this
    /// account instead of deleting it" vs. any other conflict). Prefer the plain variants;
    /// reach for this only when a caller genuinely needs to distinguish the case.
    #[error("{message}")]
    Coded {
        status: StatusCode,
        code: &'static str,
        message: String,
    },
}

impl ApiError {
    /// 409 — the account has activity history, so it must be deactivated rather than deleted.
    pub fn account_has_history(message: impl Into<String>) -> Self {
        ApiError::Coded {
            status: StatusCode::CONFLICT,
            code: "ACCOUNT_HAS_HISTORY",
            message: message.into(),
        }
    }

    /// 403 — the account exists but has been deactivated by a Host.
    pub fn account_deactivated(message: impl Into<String>) -> Self {
        ApiError::Coded {
            status: StatusCode::FORBIDDEN,
            code: "ACCOUNT_DEACTIVATED",
            message: message.into(),
        }
    }

    /// 404 — the signature verified, but no account exists for this key. Unified login never
    /// auto-creates; the frontend turns this code into a "create an account" hand-off that
    /// carries the key the user already holds.
    ///
    /// 404 rather than 401 is safe here: the check runs *after* Schnorr verification, so the
    /// caller has already proven ownership of the key and can only enumerate themselves.
    pub fn user_not_found(message: impl Into<String>) -> Self {
        ApiError::Coded {
            status: StatusCode::NOT_FOUND,
            code: "USER_NOT_FOUND",
            message: message.into(),
        }
    }

    /// 403 — the account exists but does not hold the role it tried to sign in as. `code` is
    /// the role-specific slug the legacy endpoints already return (`NOT_TECH_ADMIN`,
    /// `NOT_PARALEGAL`, `REJECTED`), kept so their response bodies stay byte-identical.
    pub fn role_not_held(code: &'static str, message: impl Into<String>) -> Self {
        ApiError::Coded {
            status: StatusCode::FORBIDDEN,
            code,
            message: message.into(),
        }
    }
}

impl ResponseError for ApiError {
    fn status_code(&self) -> StatusCode {
        match self {
            ApiError::Db(_) | ApiError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
            ApiError::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            ApiError::Forbidden(_) => StatusCode::FORBIDDEN,
            ApiError::NotFound(_) => StatusCode::NOT_FOUND,
            ApiError::BadRequest(_) => StatusCode::BAD_REQUEST,
            ApiError::Conflict(_) | ApiError::ConflictWithCode(_, _) => StatusCode::CONFLICT,
            ApiError::Unprocessable(_) => StatusCode::UNPROCESSABLE_ENTITY,
            ApiError::RateLimited(_) => StatusCode::TOO_MANY_REQUESTS,
            ApiError::Upstream(_) => StatusCode::BAD_GATEWAY,
            ApiError::ChallengeNotFound
            | ApiError::ChallengeMismatch
            | ApiError::InvalidSignature => StatusCode::UNAUTHORIZED,
            ApiError::NotSuperAdmin => StatusCode::FORBIDDEN,
            ApiError::TokenCreation(_) => StatusCode::INTERNAL_SERVER_ERROR,
            ApiError::Coded { status, .. } => *status,
        }
    }

    fn error_response(&self) -> HttpResponse {
        let code = match self {
            ApiError::Db(_) => "DB_ERROR",
            ApiError::Unauthorized(_) => "UNAUTHORIZED",
            ApiError::Forbidden(_) => "FORBIDDEN",
            ApiError::NotFound(_) => "NOT_FOUND",
            ApiError::BadRequest(_) => "INVALID_INPUT",
            ApiError::Conflict(_) => "CONFLICT",
            ApiError::ConflictWithCode(_, code) => code,
            ApiError::Unprocessable(_) => "UNPROCESSABLE",
            ApiError::RateLimited(_) => "RATE_LIMITED",
            ApiError::Upstream(_) => "UPSTREAM_ERROR",
            ApiError::Internal(_) => "INTERNAL_ERROR",
            ApiError::ChallengeNotFound => "CHALLENGE_NOT_FOUND",
            ApiError::ChallengeMismatch => "CHALLENGE_MISMATCH",
            ApiError::InvalidSignature => "INVALID_SIGNATURE",
            ApiError::NotSuperAdmin => "NOT_SUPER_ADMIN",
            ApiError::TokenCreation(_) => "TOKEN_CREATION_FAILED",
            ApiError::Coded { code, .. } => code,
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
