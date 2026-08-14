// src/errors.rs
use actix_web::{http::StatusCode, HttpResponse, ResponseError};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Database error: {0}")]
    Db(#[from] sqlx::Error),

    #[error("Database setup failed while {step}: {source}")]
    Setup {
        step: &'static str,
        #[source]
        source: sqlx::Error,
    },

    #[error("Unauthorized: {0}")]
    Unauthorized(String),
}

impl ResponseError for AppError {
    fn error_response(&self) -> HttpResponse {
        let (status, code) = match self {
            AppError::Db(_) | AppError::Setup { .. } => {
                (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR")
            }
            AppError::Unauthorized(_) => (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
        };
        HttpResponse::build(status).json(serde_json::json!({
            "error": self.to_string(),
            "code": code
        }))
    }
}
