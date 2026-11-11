// src/handlers/probono.rs
use actix_web::{get, post, web, HttpRequest, HttpResponse, Responder, ResponseError};
use chrono::{DateTime, Datelike, Utc};
use serde_json::json;
use sqlx::{PgConnection, PgPool, Row};

use crate::config::Config;
use crate::database::Database;
use crate::models::*;
use crate::services::probono::lawyer_has_active_badge;
use crate::services::probono_code as codes;
use crate::utils::{get_month_name, is_active_period, is_code_valid_for_current_period};

/// Parses the JSON body after the auth check: as an extractor it ran first, so a request with
/// no token and a bad body got 400 instead of 401.
fn parse_body<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, HttpResponse> {
    serde_json::from_slice(body).map_err(|_| {
        HttpResponse::BadRequest().json(json!({
            "error": "The request body is missing a field or is not valid JSON.",
            "code": "INVALID_BODY"
        }))
    })
}

pub const MAX_ACTIVE_PROBONO_CODES: i64 = 10;

fn code_used_response() -> HttpResponse {
    HttpResponse::Conflict().json(json!({
        "error": "This pro bono code has already been used.",
        "code": "PROBONO_CODE_USED",
        "details": {}
    }))
}

/// The browser writes the booking before it redeems, so a refused code would otherwise leave a
/// `booked` slot nobody confirmed. A paid or proof-backed booking always has a `slot_payments`
/// row and a lawyer-confirmed one has `attorney_confirmed`, so a bad code can never cancel
/// either. No notification goes out: the lawyer never agreed to this booking.
fn cancel_unredeemed_booking_sql() -> &'static str {
    "UPDATE lawyer_time_slots SET status = 'cancelled', updated_at = now()
     WHERE id = $1 AND client_id = $2 AND lawyer_id = $3
       AND status = 'booked' AND attorney_confirmed = FALSE
       AND NOT EXISTS (SELECT 1 FROM slot_payments sp WHERE sp.slot_id = $1)"
}

async fn cancel_unredeemed_booking(
    conn: &mut PgConnection,
    booking_id: i64,
    user_id: i64,
    lawyer_id: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(cancel_unredeemed_booking_sql())
        .bind(booking_id)
        .bind(user_id)
        .bind(lawyer_id)
        .execute(conn)
        .await
        .map(|_| ())
}

/// For the refusals that come before the redeem transaction. Best effort: the refusal the
/// client sees is the truth, and a leftover unconfirmed booking is the lesser harm.
async fn cancel_booking_for_refusal(
    pool: &PgPool,
    booking_id: Option<i64>,
    user_id: i32,
    lawyer_id: i32,
) {
    let Some(booking_id) = booking_id else { return };
    let result = match pool.acquire().await {
        Ok(mut conn) => {
            cancel_unredeemed_booking(&mut conn, booking_id, user_id as i64, lawyer_id as i64).await
        }
        Err(e) => Err(e),
    };
    if let Err(e) = result {
        eprintln!(
            "❌ Failed to cancel the booking of a refused pro bono code: {:?}",
            e
        );
    }
}

#[post("/generate-monthly-probono-code")]
pub async fn generate_monthly_probono_code(
    http_req: HttpRequest,
    db: web::Data<Database>,
    config: web::Data<Config>,
    body: web::Bytes,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let req: GenerateMonthlyProBonoRequest = match parse_body(&body) {
        Ok(r) => r,
        Err(resp) => return resp,
    };
    // Only the lawyer themselves can mint a code attributed to their own account —
    // previously `lawyer_id` was trusted straight from the request body, so anyone
    // (unauthenticated) could generate a redeemable code for any lawyer.
    if claims.role != "lawyer" || claims.user_id != req.lawyer_id {
        return HttpResponse::Forbidden().json(json!({
            "error": "You can only generate codes for your own account.",
            "code": "NOT_OWNER"
        }));
    }

    let Some(key) = config.probono_code_key.as_ref() else {
        return HttpResponse::ServiceUnavailable().json(json!({
            "error": "Pro bono code issuing is not configured on this server.",
            "code": "PROBONO_CODES_DISABLED"
        }));
    };

    match lawyer_has_active_badge(&db.pool, req.lawyer_id).await {
        Ok(true) => {}
        Ok(false) => {
            return HttpResponse::Forbidden().json(json!({
                "error": "You need a verification badge before you can generate pro bono codes.",
                "code": "LAWYER_NOT_BADGED"
            }));
        }
        Err(e) => {
            eprintln!("❌ Failed to check lawyer badge status: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    }

    if req.valid_month < 1 || req.valid_month > 12 {
        return HttpResponse::BadRequest().json(json!({
            "error": "Month must be between 1 and 12"
        }));
    }

    let current_year = chrono::Utc::now().year();
    if req.valid_year < current_year || req.valid_year > current_year + 2 {
        return HttpResponse::BadRequest().json(json!({
            "error": "Year must be current year or within next 2 years"
        }));
    }

    let limit_row =
        sqlx::query("SELECT probono_annual_limit FROM lawyer_profiles WHERE user_id = $1")
            .bind(req.lawyer_id)
            .fetch_optional(&db.pool)
            .await;
    let annual_limit: i32 = match limit_row {
        Ok(Some(row)) => row.get("probono_annual_limit"),
        Ok(None) => {
            return HttpResponse::BadRequest().json(json!({ "error": "Lawyer not found" }));
        }
        Err(e) => {
            eprintln!("❌ Failed to fetch lawyer's pro bono limit: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    };

    let count_row = sqlx::query(
        // Codes given to clients outside the Philippines are not part of the Philippine 60.
        "SELECT COUNT(*) as count FROM pro_bono_codes
         WHERE lawyer_id = $1 AND valid_year = $2 AND counts_toward_limit",
    )
    .bind(req.lawyer_id)
    .bind(req.valid_year)
    .fetch_one(&db.pool)
    .await;
    let generated_count: i64 = match count_row {
        Ok(row) => row.get("count"),
        Err(e) => {
            eprintln!("❌ Failed to count pro bono codes: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    };

    if generated_count >= annual_limit as i64 {
        return HttpResponse::Conflict().json(json!({
            "error": format!(
                "You've reached your annual pro bono code limit of {} for {}.",
                annual_limit, req.valid_year
            ),
            "code": "PROBONO_LIMIT_REACHED"
        }));
    }

    // Reserved codes are left out: screening approval reserves one for a named client, and
    // counting those would stop a lawyer holding 10 codes from approving requests.
    let active_rows = sqlx::query(
        "SELECT valid_month, valid_year FROM pro_bono_codes
         WHERE lawyer_id = $1 AND is_used = FALSE AND reserved_client_id IS NULL",
    )
    .bind(req.lawyer_id)
    .fetch_all(&db.pool)
    .await;
    let active_count = match active_rows {
        Ok(rows) => {
            let now = chrono::Utc::now();
            let (now_month, now_year) = (now.month() as i32, now.year());
            rows.iter()
                .filter(|r| {
                    is_active_period(
                        r.get("valid_month"),
                        r.get("valid_year"),
                        now_month,
                        now_year,
                    )
                })
                .count() as i64
        }
        Err(e) => {
            eprintln!("❌ Failed to count active pro bono codes: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    };
    if active_count >= MAX_ACTIVE_PROBONO_CODES {
        return HttpResponse::Conflict().json(json!({
            "error": format!(
                "You already have {} unused pro bono codes. Give one out or wait until one is used or expires.",
                MAX_ACTIVE_PROBONO_CODES
            ),
            "code": "PROBONO_ACTIVE_LIMIT_REACHED"
        }));
    }

    // Only the hash and the HMAC inputs are stored; the code is shown once here and can be
    // recomputed later for the owner.
    let nonce = codes::new_nonce();
    let issued_at = chrono::Utc::now().timestamp();
    let code = codes::derive_code(key, &codes::direct_input(req.lawyer_id, issued_at, &nonce));
    let code_hash = codes::hash_input(&code);

    let result = sqlx::query(
        r#"
        INSERT INTO pro_bono_codes
        (code_hash, code_kind, code_issued_at_unix, code_nonce,
         lawyer_id, description, valid_month, valid_year)
        VALUES ($1, 'direct', $2, $3, $4, $5, $6, $7)
        RETURNING id
        "#,
    )
    .bind(&code_hash)
    .bind(issued_at)
    .bind(&nonce)
    .bind(req.lawyer_id)
    .bind(&req.description)
    .bind(req.valid_month)
    .bind(req.valid_year)
    .fetch_one(&db.pool)
    .await;

    match result {
        Ok(_) => {
            let month_name = get_month_name(req.valid_month);
            let valid_period = format!("{} {}", month_name, req.valid_year);

            println!(
                "✅ Generated monthly pro bono code for lawyer {} (valid: {})",
                req.lawyer_id, valid_period
            );

            HttpResponse::Ok().json(MonthlyProBonoCodeResponse {
                code,
                message: "Monthly pro bono code generated successfully".to_string(),
                valid_month: req.valid_month,
                valid_year: req.valid_year,
                valid_period,
            })
        }
        Err(e) => {
            eprintln!("❌ Failed to generate monthly pro bono code: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to generate code"
            }))
        }
    }
}

#[derive(serde::Deserialize)]
pub struct ProBonoSettingsQuery {
    pub year: Option<i32>,
}

#[get("/probono-settings/{lawyer_id}")]
pub async fn get_probono_settings(
    http_req: HttpRequest,
    db: web::Data<Database>,
    lawyer_id: web::Path<i32>,
    query: web::Query<ProBonoSettingsQuery>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    if claims.user_id != *lawyer_id {
        return HttpResponse::Forbidden().json(json!({
            "error": "You can only view your own pro bono settings.",
            "code": "NOT_OWNER"
        }));
    }

    let valid_year = query.year.unwrap_or_else(|| chrono::Utc::now().year());

    let limit_row =
        sqlx::query("SELECT probono_annual_limit FROM lawyer_profiles WHERE user_id = $1")
            .bind(*lawyer_id)
            .fetch_optional(&db.pool)
            .await;
    let annual_limit: i32 = match limit_row {
        Ok(Some(row)) => row.get("probono_annual_limit"),
        Ok(None) => {
            return HttpResponse::BadRequest().json(json!({ "error": "Lawyer not found" }));
        }
        Err(e) => {
            eprintln!("❌ Failed to fetch lawyer's pro bono limit: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    };

    let count_row = sqlx::query(
        // Codes given to clients outside the Philippines are not part of the Philippine 60.
        "SELECT COUNT(*) as count FROM pro_bono_codes
         WHERE lawyer_id = $1 AND valid_year = $2 AND counts_toward_limit",
    )
    .bind(*lawyer_id)
    .bind(valid_year)
    .fetch_one(&db.pool)
    .await;
    let generated_count: i64 = match count_row {
        Ok(row) => row.get("count"),
        Err(e) => {
            eprintln!("❌ Failed to count pro bono codes: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    };

    HttpResponse::Ok().json(ProBonoSettingsResponse {
        annual_limit,
        valid_year,
        generated_count: generated_count as i32,
        remaining: (annual_limit as i64 - generated_count).max(0) as i32,
    })
}

#[actix_web::put("/probono-settings/{lawyer_id}")]
pub async fn update_probono_limit(
    http_req: HttpRequest,
    db: web::Data<Database>,
    lawyer_id: web::Path<i32>,
    body: web::Bytes,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let req: UpdateProBonoLimitRequest = match parse_body(&body) {
        Ok(r) => r,
        Err(resp) => return resp,
    };
    if claims.role != "lawyer" || claims.user_id != *lawyer_id {
        return HttpResponse::Forbidden().json(json!({
            "error": "You can only change your own pro bono settings.",
            "code": "NOT_OWNER"
        }));
    }

    if req.annual_limit < 1 || req.annual_limit > 365 {
        return HttpResponse::BadRequest().json(json!({
            "error": "Annual limit must be between 1 and 365"
        }));
    }

    let result = sqlx::query("UPDATE lawyer_profiles SET probono_annual_limit = $1, updated_at = now() WHERE user_id = $2")
        .bind(req.annual_limit)
        .bind(*lawyer_id)
        .execute(&db.pool)
        .await;

    match result {
        Ok(_) => HttpResponse::Ok().json(json!({
            "success": true,
            "annual_limit": req.annual_limit
        })),
        Err(e) => {
            eprintln!("❌ Failed to update pro bono annual limit: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to update limit"
            }))
        }
    }
}

/// A lawyer's monthly codes. `reserved_client_npub` is set while a code is held for a client the
/// lawyer approved: Gain listed those as available, and Approve then failed for want of a free one.
pub const LAWYER_CODES_SQL: &str = r#"
    SELECT c.id, c.code, c.description, c.valid_month, c.valid_year,
           c.is_used, c.used_by_user_id, c.created_at, c.used_at,
           c.code_kind, c.reserved_client_id, c.screening_submission_id,
           c.code_issued_at_unix, c.code_nonce, c.counts_toward_limit,
           u.npub AS reserved_client_npub
    FROM pro_bono_codes c
    LEFT JOIN users u ON u.id = c.reserved_client_id
    WHERE c.lawyer_id = $1
        AND c.valid_month IS NOT NULL
        AND c.valid_year IS NOT NULL
    ORDER BY c.valid_year DESC, c.valid_month DESC, c.created_at DESC
"#;

#[get("/lawyer-monthly-probono-codes/{lawyer_id}")]
pub async fn get_lawyer_monthly_probono_codes(
    http_req: HttpRequest,
    db: web::Data<Database>,
    config: web::Data<Config>,
    lawyer_id: web::Path<i32>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    // This returns raw, still-redeemable code strings — previously unauthenticated,
    // so anyone could harvest and redeem a lawyer's code ahead of the intended client.
    if claims.user_id != *lawyer_id {
        return HttpResponse::Forbidden().json(json!({
            "error": "You can only view your own codes.",
            "code": "NOT_OWNER"
        }));
    }

    let rows = sqlx::query(LAWYER_CODES_SQL)
        .bind(*lawyer_id)
        .fetch_all(&db.pool)
        .await;

    match rows {
        Ok(rows) => {
            let list: Vec<MonthlyProBonoCode> = rows
                .iter()
                .map(|row| {
                    let valid_month: i32 = row.get("valid_month");
                    let valid_year: i32 = row.get("valid_year");
                    let valid_period = format!("{} {}", get_month_name(valid_month), valid_year);

                    // Recomputed from the stored inputs; a legacy row falls back to its
                    // old plaintext. None when neither is available.
                    let kind: String = row.get("code_kind");
                    let nonce: Option<String> = row.get("code_nonce");
                    let recomputed = config.probono_code_key.as_ref().and_then(|key| {
                        codes::recompute(
                            key,
                            &codes::StoredInputs {
                                kind: &kind,
                                lawyer_id: *lawyer_id,
                                client_id: row.get("reserved_client_id"),
                                submission_id: row.get("screening_submission_id"),
                                issued_at_unix: row.get("code_issued_at_unix"),
                                nonce: nonce.as_deref(),
                            },
                        )
                    });

                    MonthlyProBonoCode {
                        id: row.get("id"),
                        code: recomputed.or_else(|| row.get("code")),
                        description: row.get("description"),
                        valid_month,
                        valid_year,
                        valid_period,
                        is_used: row.get("is_used"),
                        used_by_user_id: row.get("used_by_user_id"),
                        created_at: row.get("created_at"),
                        used_at: row.get("used_at"),
                        counts_toward_limit: row.get("counts_toward_limit"),
                        reserved_client_npub: row.get("reserved_client_npub"),
                    }
                })
                .collect();

            HttpResponse::Ok()
                .insert_header(("Cache-Control", "no-store"))
                .json(list)
        }
        Err(e) => {
            eprintln!("❌ Failed to fetch monthly pro bono codes: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to fetch codes"
            }))
        }
    }
}

#[post("/validate-monthly-probono-code")]
pub async fn validate_monthly_probono_code(
    http_req: HttpRequest,
    db: web::Data<Database>,
    body: web::Bytes,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let req: ValidateMonthlyProBonoRequest = match parse_body(&body) {
        Ok(r) => r,
        Err(resp) => return resp,
    };
    // Derived from the token, not the request body — otherwise any caller could probe
    // whether an arbitrary other user has already used a pro-bono code this month.
    let user_id = claims.user_id;

    let normalised = codes::normalise(&req.code);
    if !codes::is_redeemable_format(&normalised) {
        return HttpResponse::BadRequest().json(ValidateMonthlyProBonoResponse {
            valid: false,
            message: "Invalid code format".to_string(),
            code_id: None,
            restrictions: None,
        });
    }

    let result = sqlx::query(
        r#"
        SELECT id, lawyer_id, valid_month, valid_year, is_used, reserved_client_id
        FROM pro_bono_codes
        WHERE code_hash = $1
        "#,
    )
    .bind(codes::hash_normalised(&normalised))
    .fetch_optional(&db.pool)
    .await;

    match result {
        Ok(Some(row)) => {
            let code_id: i32 = row.get("id");
            let lawyer_id: i32 = row.get("lawyer_id");
            let valid_month: i32 = row.get("valid_month");
            let valid_year: i32 = row.get("valid_year");
            let is_used: bool = row.get("is_used");
            let reserved_client_id: Option<i32> = row.get("reserved_client_id");

            let now = chrono::Utc::now();
            let current_month = now.month() as i32;
            let current_year = now.year();

            if lawyer_id != req.lawyer_id {
                return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                    valid: false,
                    message: "This code is not valid for this lawyer".to_string(),
                    code_id: None,
                    restrictions: None,
                });
            }

            match lawyer_has_active_badge(&db.pool, lawyer_id).await {
                Ok(true) => {}
                Ok(false) => {
                    return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                        valid: false,
                        message: "This pro bono code is no longer valid because the issuing lawyer is not verified.".to_string(),
                        code_id: None,
                        restrictions: None,
                    });
                }
                Err(e) => {
                    eprintln!("❌ Failed to check lawyer badge status: {:?}", e);
                    return HttpResponse::InternalServerError().json(
                        ValidateMonthlyProBonoResponse {
                            valid: false,
                            message: "Error validating code".to_string(),
                            code_id: None,
                            restrictions: None,
                        },
                    );
                }
            }

            if let Some(owner_id) = reserved_client_id {
                if owner_id != user_id {
                    return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                        valid: false,
                        message: "This code is not valid for this client".to_string(),
                        code_id: None,
                        restrictions: None,
                    });
                }
            }

            if is_used {
                return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                    valid: false,
                    message: "This code has already been used".to_string(),
                    code_id: None,
                    restrictions: None,
                });
            }

            let is_valid_period = is_code_valid_for_current_period(valid_month, valid_year);

            if !is_valid_period {
                let valid_period = format!("{} {}", get_month_name(valid_month), valid_year);
                let current_period = format!("{} {}", get_month_name(current_month), current_year);

                return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                    valid: false,
                    message: format!(
                        "This code is only valid during {}. Current month is {}.",
                        valid_period, current_period
                    ),
                    code_id: None,
                    restrictions: Some(ProBonoRestrictions {
                        already_used_this_month: false,
                        code_valid_for_month: valid_period,
                        current_month: current_period,
                        can_use_now: false,
                        used_with_lawyer: None,
                    }),
                });
            }

            HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                valid: true,
                message: "Valid monthly pro bono code".to_string(),
                code_id: Some(code_id),
                restrictions: None,
            })
        }
        Ok(None) => HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
            valid: false,
            message: "Invalid code".to_string(),
            code_id: None,
            restrictions: None,
        }),
        Err(e) => {
            eprintln!("❌ Error validating code: {:?}", e);
            HttpResponse::InternalServerError().json(ValidateMonthlyProBonoResponse {
                valid: false,
                message: "Error validating code".to_string(),
                code_id: None,
                restrictions: None,
            })
        }
    }
}

/// Books the client's pro bono consultation by spending their code, once only.
/// This runs when the user confirms a booking with a pro bono code. If the code was just spent,
/// expired or belongs to someone else, the booking is cancelled and they are told why instead of
/// seeing a confirmation.
#[post("/use-monthly-probono-code")]
pub async fn use_monthly_probono_code(
    http_req: HttpRequest,
    db: web::Data<Database>,
    body: web::Bytes,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    let req: serde_json::Value = match parse_body(&body) {
        Ok(r) => r,
        Err(resp) => return resp,
    };
    // user_id is derived from the token, never trusted from the body — this endpoint
    // mutates state (burns a code, records usage), so a client-supplied user_id would
    // let anyone burn someone else's valid code or fabricate a usage record.
    let user_id = claims.user_id;

    // Looked up by the code itself, never a bare id: ids are sequential, so with no per-client
    // monthly limit anyone could count through them and burn other lawyers' unused codes.
    let booking_id = req.get("booking_id").and_then(|v| v.as_i64());
    let normalised = match req
        .get("code")
        .and_then(|v| v.as_str())
        .map(codes::normalise)
    {
        Some(c) if codes::is_redeemable_format(&c) => c,
        _ => {
            return HttpResponse::BadRequest().json(json!({
                "error": "A valid code is required",
                "code": "INVALID_CODE"
            }))
        }
    };

    let code_info = sqlx::query(
        "SELECT id, lawyer_id, reserved_client_id, valid_month, valid_year
         FROM pro_bono_codes WHERE code_hash = $1",
    )
    .bind(codes::hash_normalised(&normalised))
    .fetch_optional(&db.pool)
    .await;

    let (code_id, lawyer_id, reserved_client_id) = match code_info {
        Ok(Some(row)) => {
            if !is_code_valid_for_current_period(row.get("valid_month"), row.get("valid_year")) {
                cancel_booking_for_refusal(
                    &db.pool,
                    booking_id,
                    user_id,
                    row.get::<i32, _>("lawyer_id"),
                )
                .await;
                return HttpResponse::BadRequest().json(json!({
                    "error": "This code is not valid in the current month.",
                    "code": "CODE_NOT_CURRENT"
                }));
            }
            (
                row.get::<i32, _>("id"),
                row.get::<i32, _>("lawyer_id"),
                row.get::<Option<i32>, _>("reserved_client_id"),
            )
        }
        _ => {
            return HttpResponse::BadRequest().json(json!({
                "error": "Code not found"
            }));
        }
    };

    if let Some(owner_id) = reserved_client_id {
        if owner_id != user_id {
            cancel_booking_for_refusal(&db.pool, booking_id, user_id, lawyer_id).await;
            return HttpResponse::BadRequest().json(json!({
            "error": "Code is already reserved for a different client.",
                "code": "NOT_OWNER"
            }));
        }
    }

    match lawyer_has_active_badge(&db.pool, lawyer_id).await {
        Ok(true) => {}
        Ok(false) => {
            cancel_booking_for_refusal(&db.pool, booking_id, user_id, lawyer_id).await;
            return HttpResponse::Conflict().json(json!({
                "error": "This pro bono code is no longer valid because the issuing lawyer is not verified.",
                "code": "LAWYER_NOT_BADGED"
            }));
        }
        Err(e) => {
            eprintln!("❌ Failed to check lawyer badge status: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    }

    // If a booking_id is supplied, it must actually be this caller's own booking with
    // this same lawyer — otherwise a valid code could be redeemed against a fabricated
    // or someone else's booking_id, since `lawyer_time_slots` is never checked here
    // otherwise. `lawyer_time_slots.id` is bigint; the caller sends it as a JSON number.
    if let Some(booking_id) = booking_id {
        let booking =
            sqlx::query("SELECT client_id, lawyer_id FROM lawyer_time_slots WHERE id = $1")
                .bind(booking_id)
                .fetch_optional(&db.pool)
                .await;

        match booking {
            Ok(Some(row)) => {
                let booking_client_id: Option<i64> = row.get("client_id");
                let booking_lawyer_id: i64 = row.get("lawyer_id");
                if booking_client_id != Some(user_id as i64)
                    || booking_lawyer_id != lawyer_id as i64
                {
                    return HttpResponse::Forbidden().json(json!({
                        "error": "This booking does not belong to you and this lawyer.",
                        "code": "NOT_OWNER"
                    }));
                }
            }
            Ok(None) => {
                return HttpResponse::BadRequest().json(json!({ "error": "Booking not found" }));
            }
            Err(e) => {
                eprintln!("❌ Failed to verify booking ownership: {:?}", e);
                return HttpResponse::InternalServerError()
                    .json(json!({ "error": "Database error" }));
            }
        }
    }

    let booking_id = booking_id.map(|b| b as i32);

    let now = chrono::Utc::now();
    let current_month = now.month() as i32;
    let current_year = now.year();

    let mut tx = match db.pool.begin().await {
        Ok(tx) => tx,
        Err(e) => {
            eprintln!("❌ Failed to start transaction: {:?}", e);
            return HttpResponse::InternalServerError().json(json!({
                "error": "Database error"
            }));
        }
    };

    let update_result = sqlx::query(
        r#"
        UPDATE pro_bono_codes
        SET is_used = TRUE, used_at = CURRENT_TIMESTAMP, used_by_user_id = $1
        WHERE id = $2 AND is_used = FALSE AND (reserved_client_id IS NULL OR reserved_client_id = $1)
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(code_id)
    .fetch_optional(&mut *tx)
    .await;

    match update_result {
        Ok(Some(_)) => {}
        Ok(None) => {
            // Spent between validate and now, most likely by the same code in another tab.
            if let Some(booking_id) = booking_id {
                if let Err(e) = cancel_unredeemed_booking(
                    &mut tx,
                    booking_id as i64,
                    user_id as i64,
                    lawyer_id as i64,
                )
                .await
                {
                    eprintln!(
                        "❌ Failed to cancel the booking of a spent pro bono code: {:?}",
                        e
                    );
                    let _ = tx.rollback().await;
                    return code_used_response();
                }
                if let Err(e) = tx.commit().await {
                    eprintln!("❌ Failed to commit the cancelled booking: {:?}", e);
                }
            } else {
                let _ = tx.rollback().await;
            }
            return code_used_response();
        }
        Err(e) => {
            eprintln!("❌ Failed to redeem pro bono code: {:?}", e);
            let _ = tx.rollback().await;
            return HttpResponse::InternalServerError().json(json!({ "error": "Database error" }));
        }
    }

    let usage_result = sqlx::query(
        r#"
        INSERT INTO pro_bono_monthly_usage
        (user_id, lawyer_id, booking_month, booking_year, code_id, booking_id)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(user_id)
    .bind(lawyer_id)
    .bind(current_month)
    .bind(current_year)
    .bind(code_id)
    .bind(booking_id)
    .execute(&mut *tx)
    .await;

    match usage_result {
        Ok(_) => {
            // A redeemed code is the server-side proof a pro bono booking needs, so the booking it
            // was redeemed for is confirmed here, in the same transaction. Ownership is repeated in
            // the WHERE rather than trusted from the check above, which ran outside this transaction.
            if let Some(booking_id) = booking_id {
                if let Err(e) = sqlx::query(
                    "UPDATE lawyer_time_slots SET attorney_confirmed = TRUE
                     WHERE id = $1 AND client_id = $2 AND lawyer_id = $3 AND status = 'booked'",
                )
                .bind(booking_id)
                .bind(user_id as i64)
                .bind(lawyer_id as i64)
                .execute(&mut *tx)
                .await
                {
                    eprintln!("❌ Failed to confirm pro bono booking: {:?}", e);
                    let _ = tx.rollback().await;
                    return HttpResponse::InternalServerError().json(json!({
                        "error": "Failed to complete booking"
                    }));
                }
            }

            if let Err(e) = tx.commit().await {
                eprintln!("❌ Failed to commit transaction: {:?}", e);
                return HttpResponse::InternalServerError().json(json!({
                    "error": "Failed to complete booking"
                }));
            }

            println!(
                "✅ Pro bono code {} used by user {} for lawyer {} in {} {}",
                code_id,
                user_id,
                lawyer_id,
                get_month_name(current_month),
                current_year
            );

            HttpResponse::Ok().json(json!({
                "success": true,
                "message": "Code marked as used and monthly usage recorded"
            }))
        }
        Err(e) => {
            let _ = tx.rollback().await;

            let error_msg = format!("{:?}", e);
            if error_msg.contains("unique_user_month") {
                return HttpResponse::BadRequest().json(json!({
                    "error": "You have already used a pro bono code this month"
                }));
            }

            eprintln!("❌ Error recording monthly usage: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to record usage"
            }))
        }
    }
}

#[get("/user-probono-usage/{user_id}")]
pub async fn get_user_probono_usage(
    http_req: HttpRequest,
    db: web::Data<Database>,
    user_id: web::Path<i32>,
) -> impl Responder {
    let claims = match crate::auth::check_auth_bearer(&http_req) {
        Ok(c) => c,
        Err(e) => return e.error_response(),
    };
    // Self-scoped: this is a client's own redemption history, not a lookup tool for
    // other users' pro-bono usage.
    if claims.user_id != *user_id {
        return HttpResponse::Forbidden().json(json!({
            "error": "You can only view your own usage history.",
            "code": "NOT_OWNER"
        }));
    }

    let usage = sqlx::query(
        r#"
        SELECT
            pbu.booking_month,
            pbu.booking_year,
            pbu.created_at,
            u.npub as lawyer_name
        FROM pro_bono_monthly_usage pbu
        JOIN pro_bono_codes pbc ON pbu.code_id = pbc.id
        JOIN users u ON pbu.lawyer_id = u.id
        WHERE pbu.user_id = $1
        ORDER BY pbu.booking_year DESC, pbu.booking_month DESC
        "#,
    )
    .bind(*user_id)
    .fetch_all(&db.pool)
    .await;

    match usage {
        Ok(rows) => {
            let history: Vec<serde_json::Value> = rows
                .iter()
                .map(|row| {
                    let month: i32 = row.get("booking_month");
                    let year: i32 = row.get("booking_year");
                    let period = format!("{} {}", get_month_name(month), year);

                    json!({
                        "period": period,
                        "lawyer_name": row.get::<String, _>("lawyer_name"),
                        "used_at": row.get::<DateTime<Utc>, _>("created_at"),
                    })
                })
                .collect();

            HttpResponse::Ok().json(history)
        }
        Err(e) => {
            eprintln!("❌ Failed to fetch usage history: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to fetch history"
            }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::body::to_bytes;
    use actix_web::http::StatusCode;

    #[actix_web::test]
    async fn code_used_response_is_a_coded_409() {
        let resp = code_used_response();
        assert_eq!(resp.status(), StatusCode::CONFLICT);
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(resp.into_body()).await.unwrap()).unwrap();
        assert_eq!(body["code"], "PROBONO_CODE_USED");
        assert!(body["error"].as_str().is_some_and(|m| !m.is_empty()));
        assert!(body["details"].is_object());
    }

    #[test]
    fn cancel_sql_never_touches_a_paid_or_confirmed_booking() {
        let sql = cancel_unredeemed_booking_sql();
        for guard in [
            "id = $1",
            "client_id = $2",
            "lawyer_id = $3",
            "status = 'booked'",
            "attorney_confirmed = FALSE",
            "NOT EXISTS (SELECT 1 FROM slot_payments",
        ] {
            assert!(sql.contains(guard), "missing guard `{guard}` in: {sql}");
        }
    }
}
