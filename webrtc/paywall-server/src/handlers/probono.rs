use actix_web::{delete, get, post, web, HttpResponse, Responder};
use chrono::{Datelike, NaiveDateTime};
use serde_json::json;
use sqlx::Row;

use crate::database::Database;
use crate::models::*;
use crate::services::probono as probono_service;
use crate::utils::{
    generate_pro_bono_code, get_month_name, is_code_valid_for_current_period, validate_hex_string,
};

// ==================== Time-Limited Pro Bono Codes ====================

#[post("/generate-probono-code")]
pub async fn generate_probono_code(
    db: web::Data<Database>,
    req: web::Json<GenerateProBonoRequest>,
) -> impl Responder {
    let code = generate_pro_bono_code();

    let expires_at = req
        .expires_in_days
        .map(|days| chrono::Utc::now().naive_utc() + chrono::Duration::days(days as i64));

    let result = sqlx::query(
        r#"
        INSERT INTO pro_bono_codes (code, lawyer_id, description, expires_at) 
        VALUES ($1, $2, $3, $4)
        RETURNING id
        "#,
    )
    .bind(&code)
    .bind(req.lawyer_id)
    .bind(&req.description)
    .bind(&expires_at)
    .fetch_one(&db.pool)
    .await;

    match result {
        Ok(_) => {
            println!(
                "✅ Generated pro bono code for lawyer {}: {}",
                req.lawyer_id,
                &code[..16]
            );

            HttpResponse::Ok().json(ProBonoCodeResponse {
                code,
                message: "Pro bono code generated successfully".to_string(),
                expires_at: expires_at.map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string()),
            })
        }
        Err(e) => {
            eprintln!("❌ Failed to generate pro bono code: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to generate pro bono code"
            }))
        }
    }
}

#[get("/lawyer-probono-codes/{lawyer_id}")]
pub async fn get_lawyer_probono_codes(
    db: web::Data<Database>,
    lawyer_id: web::Path<i32>,
) -> impl Responder {
    let codes = sqlx::query_as::<
        _,
        (
            i32,
            String,
            Option<String>,
            bool,
            Option<i32>,
            NaiveDateTime,
            Option<NaiveDateTime>,
            Option<NaiveDateTime>,
        ),
    >(
        r#"
        SELECT id, code, description, is_used, used_by_user_id, 
               created_at, used_at, expires_at
        FROM pro_bono_codes 
        WHERE lawyer_id = $1 
        ORDER BY created_at DESC
        "#,
    )
    .bind(*lawyer_id)
    .fetch_all(&db.pool)
    .await;

    match codes {
        Ok(rows) => {
            let codes: Vec<ProBonoCode> = rows
                .into_iter()
                .map(|row| ProBonoCode {
                    id: row.0,
                    code: row.1,
                    description: row.2,
                    is_used: row.3,
                    used_by_user_id: row.4,
                    created_at: row.5,
                    used_at: row.6,
                    expires_at: row.7,
                })
                .collect();

            HttpResponse::Ok().json(codes)
        }
        Err(e) => {
            eprintln!("❌ Failed to fetch pro bono codes: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to fetch codes"
            }))
        }
    }
}

#[post("/validate-probono-code")]
pub async fn validate_probono_code(
    db: web::Data<Database>,
    req: web::Json<ValidateProBonoRequest>,
) -> impl Responder {
    let code = req.code.trim();

    if !validate_hex_string(code, 64) {
        return HttpResponse::BadRequest().json(ValidateProBonoResponse {
            valid: false,
            message: "Invalid code format".to_string(),
            code_id: None,
        });
    }

    let result = sqlx::query(
        r#"
        SELECT id, lawyer_id, is_used, expires_at
        FROM pro_bono_codes 
        WHERE code = $1 AND expires_at IS NOT NULL
        "#,
    )
    .bind(code)
    .fetch_optional(&db.pool)
    .await;

    match result {
        Ok(Some(row)) => {
            let code_id: i32 = row.get("id");
            let lawyer_id: i32 = row.get("lawyer_id");
            let is_used: bool = row.get("is_used");
            let expires_at: Option<NaiveDateTime> = row.get("expires_at");

            if lawyer_id != req.lawyer_id {
                return HttpResponse::Ok().json(ValidateProBonoResponse {
                    valid: false,
                    message: "This code is not valid for this lawyer".to_string(),
                    code_id: None,
                });
            }

            if is_used {
                return HttpResponse::Ok().json(ValidateProBonoResponse {
                    valid: false,
                    message: "This code has already been used".to_string(),
                    code_id: None,
                });
            }

            if let Some(exp) = expires_at {
                if exp < chrono::Utc::now().naive_utc() {
                    return HttpResponse::Ok().json(ValidateProBonoResponse {
                        valid: false,
                        message: "This code has expired".to_string(),
                        code_id: None,
                    });
                }
            }

            HttpResponse::Ok().json(ValidateProBonoResponse {
                valid: true,
                message: "Valid pro bono code".to_string(),
                code_id: Some(code_id),
            })
        }
        Ok(None) => HttpResponse::Ok().json(ValidateProBonoResponse {
            valid: false,
            message: "Invalid code".to_string(),
            code_id: None,
        }),
        Err(e) => {
            eprintln!("❌ Error validating code: {:?}", e);
            HttpResponse::InternalServerError().json(ValidateProBonoResponse {
                valid: false,
                message: "Error validating code".to_string(),
                code_id: None,
            })
        }
    }
}

#[post("/use-probono-code")]
pub async fn use_probono_code(
    db: web::Data<Database>,
    req: web::Json<serde_json::Value>,
) -> impl Responder {
    let code_id = req
        .get("code_id")
        .and_then(|v| v.as_i64())
        .map(|v| v as i32);
    let user_id = match req.get("user_id").and_then(|v| v.as_i64()) {
        Some(id) => id as i32,
        None => {
            return HttpResponse::BadRequest().json(json!({
                "error": "user_id is required to claim a pro bono code"
            }))
        }
    };

    if code_id.is_none() {
        return HttpResponse::BadRequest().json(json!({
            "error": "code_id required"
        }));
    }

    let result = sqlx::query(
        r#"
        UPDATE pro_bono_codes 
        SET is_used = TRUE, used_at = CURRENT_TIMESTAMP, used_by_user_id = $1
        WHERE id = $2 AND is_used = FALSE
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(code_id.unwrap())
    .fetch_optional(&db.pool)
    .await;

    match result {
        Ok(Some(_)) => {
            println!("✅ Pro bono code {} marked as used", code_id.unwrap());
            HttpResponse::Ok().json(json!({
                "success": true,
                "message": "Code marked as used"
            }))
        }
        Ok(None) => HttpResponse::BadRequest().json(json!({
            "error": "Code not found or already used"
        })),
        Err(e) => {
            eprintln!("❌ Error marking code as used: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to update code"
            }))
        }
    }
}

#[delete("/probono-code/{code_id}")]
pub async fn delete_probono_code(
    db: web::Data<Database>,
    code_id: web::Path<i32>,
) -> impl Responder {
    let result =
        sqlx::query("DELETE FROM pro_bono_codes WHERE id = $1 AND is_used = FALSE RETURNING id")
            .bind(*code_id)
            .fetch_optional(&db.pool)
            .await;

    match result {
        Ok(Some(_)) => HttpResponse::Ok().json(json!({
            "success": true,
            "message": "Code deleted successfully"
        })),
        Ok(None) => HttpResponse::BadRequest().json(json!({
            "error": "Code not found or already used"
        })),
        Err(e) => {
            eprintln!("❌ Error deleting code: {:?}", e);
            HttpResponse::InternalServerError().json(json!({
                "error": "Failed to delete code"
            }))
        }
    }
}

// ==================== Monthly Pro Bono Codes ====================

#[post("/generate-monthly-probono-code")]
pub async fn generate_monthly_probono_code(
    db: web::Data<Database>,
    req: web::Json<GenerateMonthlyProBonoRequest>,
) -> impl Responder {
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

    let code = generate_pro_bono_code();

    let result = sqlx::query(
        r#"
        INSERT INTO pro_bono_codes 
        (code, lawyer_id, description, valid_month, valid_year) 
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id
        "#,
    )
    .bind(&code)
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
                "✅ Generated monthly pro bono code for lawyer {}: {} (valid: {})",
                req.lawyer_id,
                &code[..16],
                valid_period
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

#[get("/lawyer-monthly-probono-codes/{lawyer_id}")]
pub async fn get_lawyer_monthly_probono_codes(
    db: web::Data<Database>,
    lawyer_id: web::Path<i32>,
) -> impl Responder {
    let codes = sqlx::query_as::<
        _,
        (
            i32,
            String,
            Option<String>,
            i32,
            i32,
            bool,
            Option<i32>,
            NaiveDateTime,
            Option<NaiveDateTime>,
        ),
    >(
        r#"
        SELECT id, code, description, valid_month, valid_year, 
               is_used, used_by_user_id, created_at, used_at
        FROM pro_bono_codes 
        WHERE lawyer_id = $1 
        ORDER BY valid_year DESC, valid_month DESC, created_at DESC
        "#,
    )
    .bind(*lawyer_id)
    .fetch_all(&db.pool)
    .await;

    match codes {
        Ok(rows) => {
            let codes: Vec<MonthlyProBonoCode> = rows
                .into_iter()
                .map(|row| {
                    let month_name = get_month_name(row.3);
                    let valid_period = format!("{} {}", month_name, row.4);

                    MonthlyProBonoCode {
                        id: row.0,
                        code: row.1,
                        description: row.2,
                        valid_month: row.3,
                        valid_year: row.4,
                        valid_period,
                        is_used: row.5,
                        used_by_user_id: row.6,
                        created_at: row.7,
                        used_at: row.8,
                    }
                })
                .collect();

            HttpResponse::Ok().json(codes)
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
    db: web::Data<Database>,
    req: web::Json<ValidateMonthlyProBonoRequest>,
) -> impl Responder {
    let code = req.code.trim();
    let user_id = req.user_id;

    if !validate_hex_string(code, 64) {
        return HttpResponse::BadRequest().json(ValidateMonthlyProBonoResponse {
            valid: false,
            message: "Invalid code format".to_string(),
            code_id: None,
            restrictions: None,
        });
    }

    let result = sqlx::query(
        r#"
        SELECT id, lawyer_id, valid_month, valid_year, is_used
        FROM pro_bono_codes 
        WHERE code = $1
        "#,
    )
    .bind(code)
    .fetch_optional(&db.pool)
    .await;

    match result {
        Ok(Some(row)) => {
            let code_id: i32 = row.get("id");
            let lawyer_id: i32 = row.get("lawyer_id");
            let valid_month: i32 = row.get("valid_month");
            let valid_year: i32 = row.get("valid_year");
            let is_used: bool = row.get("is_used");

            let now = chrono::Utc::now().naive_utc();
            let current_month = now.month() as i32;
            let current_year = now.year();

            // Check 1: Does code belong to this lawyer?
            if lawyer_id != req.lawyer_id {
                return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                    valid: false,
                    message: "This code is not valid for this lawyer".to_string(),
                    code_id: None,
                    restrictions: None,
                });
            }

            // Check 2: Is code already used?
            if is_used {
                return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                    valid: false,
                    message: "This code has already been used".to_string(),
                    code_id: None,
                    restrictions: None,
                });
            }

            // Check 3: Is it the correct month for this code?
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

            // Check 4: Has user already used ANY pro bono code this month?
            match probono_service::has_user_used_probono_this_month(&db.pool, user_id).await {
                Ok(Some((used_lawyer_id, lawyer_name))) => {
                    let current_period =
                        format!("{} {}", get_month_name(current_month), current_year);

                    return HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                        valid: false,
                        message: format!(
                            "You have already used a pro bono code in {}. You can only book ONE pro bono consultation per month (with any lawyer). You already booked with {}. Next booking available next month.",
                            current_period, lawyer_name
                        ),
                        code_id: None,
                        restrictions: Some(ProBonoRestrictions {
                            already_used_this_month: true,
                            code_valid_for_month: current_period.clone(),
                            current_month: current_period,
                            can_use_now: false,
                            used_with_lawyer: Some(lawyer_name),
                        }),
                    });
                }
                Ok(None) => HttpResponse::Ok().json(ValidateMonthlyProBonoResponse {
                    valid: true,
                    message: "Valid monthly pro bono code".to_string(),
                    code_id: Some(code_id),
                    restrictions: None,
                }),
                Err(e) => {
                    eprintln!("❌ Error checking monthly usage: {:?}", e);
                    HttpResponse::InternalServerError().json(ValidateMonthlyProBonoResponse {
                        valid: false,
                        message: "Error validating code".to_string(),
                        code_id: None,
                        restrictions: None,
                    })
                }
            }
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

#[post("/use-monthly-probono-code")]
pub async fn use_monthly_probono_code(
    db: web::Data<Database>,
    req: web::Json<serde_json::Value>,
) -> impl Responder {
    let code_id = req
        .get("code_id")
        .and_then(|v| v.as_i64())
        .map(|v| v as i32);
    let user_id = req
        .get("user_id")
        .and_then(|v| v.as_i64())
        .map(|v| v as i32);
    let booking_id = req
        .get("booking_id")
        .and_then(|v| v.as_i64())
        .map(|v| v as i32);

    if code_id.is_none() || user_id.is_none() {
        return HttpResponse::BadRequest().json(json!({
            "error": "code_id and user_id required"
        }));
    }

    let code_id = code_id.unwrap();
    let user_id = user_id.unwrap();

    let code_info = sqlx::query("SELECT lawyer_id FROM pro_bono_codes WHERE id = $1")
        .bind(code_id)
        .fetch_optional(&db.pool)
        .await;

    let lawyer_id = match code_info {
        Ok(Some(row)) => row.get::<i32, _>("lawyer_id"),
        _ => {
            return HttpResponse::BadRequest().json(json!({
                "error": "Code not found"
            }));
        }
    };

    let now = chrono::Utc::now().naive_utc();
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
        WHERE id = $2 AND is_used = FALSE
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(code_id)
    .fetch_optional(&mut *tx)
    .await;

    if update_result.is_err() || update_result.as_ref().unwrap().is_none() {
        let _ = tx.rollback().await;
        return HttpResponse::BadRequest().json(json!({
            "error": "Code not found or already used"
        }));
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
    db: web::Data<Database>,
    user_id: web::Path<i32>,
) -> impl Responder {
    let usage = sqlx::query(
        r#"
        SELECT 
            pbu.booking_month,
            pbu.booking_year,
            pbu.created_at,
            pbc.code,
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
                        "used_at": row.get::<NaiveDateTime, _>("created_at"),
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
