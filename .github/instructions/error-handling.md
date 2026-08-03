# MIL - Online — Error Handling Instructions

> These instructions are scoped to all Rust backend, paywall server, and React/TypeScript frontend files.
> They encode mandatory error handling patterns specific to the MIL - Online codebase.
> Follow them when writing new code or modifying existing files, especially with your preferred coding agent.

---

## 1. Project Context

MIL - Online is a legal collaboration platform with three distinct runtime targets:

| Target | Location | Framework |
|---|---|---|
| **Main Rust backend** | `webrtc/src-rust/` | Actix-Web + SQLx + tracing |
| **Paywall server** | `webrtc/paywall-server/` | Actix-Web + SQLx + BTCPay Server |
| **React frontend** | `webrtc/src/` | React 18 + TypeScript + Axios |

**Why error handling matters here specifically:**
- Auth failures can silently leave users in a broken half-authenticated state (Nostr challenge-response + JWT rotation).
- Document editing sessions involve WebRTC peer connections, Yjs CRDT sync, and WebSocket relay — any silent failure drops real-time collaboration without user feedback.
- Lightning payment flows must surface invoice/webhook errors to users immediately; silent failures cause perceived payment loss.
- The app runs under TLS in production. Startup misconfiguration (missing certs, missing `DATABASE_URL`) must be loud and fast; runtime handler errors must never crash the process.

---

## 2. Shared API Error Contract

Both Rust backends and the frontend must agree on a single JSON error shape. All error HTTP responses from handlers **must** use this structure:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE",
  "details": { }
}
```

- `error` — required, always a string, safe to show to the end user.
- `code` — optional machine-readable slug (e.g. `"CHALLENGE_NOT_FOUND"`, `"DB_ERROR"`, `"INVALID_SIGNATURE"`). Used for frontend error-code branching.
- `details` — optional, include only non-sensitive context (never stack traces, never raw SQL errors).

### TypeScript interface (add to `webrtc/src/components/Utils/apiClient.ts` or a shared types file)

```ts
export interface ApiError {
  error: string;
  code?: string;
  details?: Record<string, unknown>;
}

/** Type-narrow an Axios error to ApiError */
export function extractApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as ApiError | undefined;
    return data?.error ?? err.message ?? "An unexpected error occurred.";
  }
  if (err instanceof Error) return err.message;
  return "An unexpected error occurred.";
}
```

### HTTP status → error category mapping

| Status | Meaning | Example `code` |
|---|---|---|
| 400 | Bad request / validation | `"INVALID_INPUT"` |
| 401 | Auth required / token expired | `"UNAUTHORIZED"` |
| 403 | Authenticated but not allowed | `"FORBIDDEN"` |
| 404 | Resource not found | `"NOT_FOUND"` |
| 409 | Conflict (duplicate, already exists) | `"CONFLICT"` |
| 422 | Semantic validation failure | `"UNPROCESSABLE"` |
| 429 | Rate limited | `"RATE_LIMITED"` |
| 500 | Unexpected server error | `"INTERNAL_ERROR"` |
| 502 | Upstream dependency failed | `"UPSTREAM_ERROR"` |

---

## 3. Rust Backend (`webrtc/src-rust/`)

### 3a. Use a central `ApiError` type — never raw `.unwrap()` in handlers

A single `ApiError` enum lives in `src/components/errors.rs` (via `thiserror`), covering the full set of handler error cases (`Db`, `Unauthorized`, `ChallengeNotFound`, `ChallengeMismatch`, `InvalidSignature`, `Forbidden`, `LawyerNotApproved`, `NotFound`, `BadRequest`, `InvalidNpub`, `Conflict`, `ConflictWithCode`, `InviteNotPending`, `Upstream`, `Internal`, `NotSuperAdmin`, `TokenCreation`, etc.). Add new variants there rather than reaching for `HttpResponse::...().json(...)` inline in a handler:

```rust
use actix_web::{HttpResponse, ResponseError};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ApiError {
    #[error("Database error")]
    Db(#[from] sqlx::Error),

    #[error("{0}")]
    Unauthorized(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    BadRequest(String),

    #[error("{0}")]
    Internal(String),

    // ...additional domain-specific variants as needed
}

impl ResponseError for ApiError {
    fn error_response(&self) -> HttpResponse {
        use ApiError::*;
        let (status, code) = match self {
            Db(_)       => (actix_web::http::StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR"),
            Unauthorized(_) => (actix_web::http::StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
            NotFound(_) => (actix_web::http::StatusCode::NOT_FOUND, "NOT_FOUND"),
            BadRequest(_) => (actix_web::http::StatusCode::BAD_REQUEST, "INVALID_INPUT"),
            Internal(_) => (actix_web::http::StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR"),
            _ => (actix_web::http::StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR"),
        };
        // Never leak raw DB/internal error text — log it, return a generic message for those variants.
        HttpResponse::build(status).json(serde_json::json!({
            "error": self.to_string(),
            "code": code
        }))
    }
}
```
