//! `GET /api/probono/codes` -- the in-app way to see a pro bono code. Codes are not stored, so
//! they are recomputed here from the row's HMAC inputs. A client sees only codes reserved for
//! them; a lawyer sees the codes they issued. Gated by `bearer_auth_middleware`.

use actix_web::{web, HttpResponse};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::components::errors::ApiError;
use crate::components::services::probono_code::{recompute, CodeKey, StoredInputs};
use crate::components::structs::auth::Claims;

/// `None` when `PROBONO_CODE_HMAC_KEY` is unset: issuing is off, but codes already stored as
/// hashes still redeem, so the server must still boot.
#[derive(Clone)]
pub struct ProbonoCodeKey(pub Option<CodeKey>);

#[derive(Deserialize)]
pub struct CodesQuery {
    pub lawyer_id: Option<i32>,
}

#[derive(Serialize)]
struct CodeView {
    id: i32,
    lawyer_id: i32,
    valid_month: i32,
    valid_year: i32,
    is_used: bool,
    /// Null when it cannot be recomputed (no key configured, or the inputs were cleared).
    code: Option<String>,
}

pub async fn list_probono_codes(
    claims: Claims,
    pool: web::Data<PgPool>,
    key: web::Data<ProbonoCodeKey>,
    query: web::Query<CodesQuery>,
) -> Result<HttpResponse, ApiError> {
    let sql = match claims.role.as_str() {
        // A client's unused codes only; `lawyer_id` narrows to the lawyer they are booking.
        "client" => {
            "SELECT * FROM pro_bono_codes
             WHERE reserved_client_id = $1 AND is_used = FALSE
               AND ($2::int IS NULL OR lawyer_id = $2)
             ORDER BY created_at DESC"
        }
        "lawyer" => {
            "SELECT * FROM pro_bono_codes
             WHERE lawyer_id = $1 AND ($2::int IS NULL OR lawyer_id = $2)
             ORDER BY valid_year DESC, valid_month DESC, created_at DESC"
        }
        _ => {
            return Err(ApiError::Forbidden(
                "Only clients and lawyers have pro bono codes".into(),
            ))
        }
    };

    let rows = sqlx::query(sql)
        .bind(claims.user_id)
        .bind(query.lawyer_id)
        .fetch_all(pool.get_ref())
        .await
        .map_err(ApiError::Db)?;

    let codes: Vec<CodeView> = rows
        .iter()
        .map(|row| {
            let lawyer_id: i32 = row.get("lawyer_id");
            let kind: String = row.get("code_kind");
            let nonce: Option<String> = row.get("code_nonce");
            let recomputed = key.0.as_ref().and_then(|k| {
                recompute(
                    k,
                    &StoredInputs {
                        kind: &kind,
                        lawyer_id,
                        client_id: row.get("reserved_client_id"),
                        submission_id: row.get("screening_submission_id"),
                        issued_at_unix: row.get("code_issued_at_unix"),
                        nonce: nonce.as_deref(),
                    },
                )
            });
            CodeView {
                id: row.get("id"),
                lawyer_id,
                valid_month: row.get("valid_month"),
                valid_year: row.get("valid_year"),
                is_used: row.get("is_used"),
                // Legacy rows still hold their old plaintext.
                code: recomputed.or_else(|| row.get("code")),
            }
        })
        .collect();

    Ok(HttpResponse::Ok()
        .insert_header(("Cache-Control", "no-store"))
        .json(codes))
}
