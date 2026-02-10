use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

// ==================== Invoice Models ====================

#[derive(Deserialize)]
pub struct InvoiceQuery {
    pub lawyer_id: i64,
}

#[derive(Deserialize)]
pub struct CheckQuery {
    pub invoice_id: i32,
}

#[derive(Deserialize)]
pub struct VerifyRequest {
    pub invoice_id: i32,
    pub preimage: String,
}

#[derive(Serialize)]
pub struct VerifyResponse {
    pub verified: bool,
    pub blocked: bool,
    pub message: String,
    pub remaining_seconds: Option<i64>,
}

#[derive(Serialize)]
pub struct InvoiceResponse {
    pub id: i32,
    pub invoice: String,
    pub wallet: String,
    pub qr_svg: String,
    pub message: String,
    pub consultation_fee_sats: i32,
    pub platform_fee_sats: i32,
    pub platform_fee_percentage: f64,
    pub amount_forwarded_to_lawyer_sats: i32,
    pub total_amount_sats: i32,
}

// ==================== Alby API Models ====================

#[derive(Deserialize, Debug)]
pub struct AlbyInvoiceResponse {
    pub payment_request: String,
    pub payment_hash: String,
}

#[derive(Deserialize, Debug)]
pub struct AlbyPayInvoiceResponse {
    pub preimage: String,
    #[serde(default)]
    pub amount: Option<i64>,
}

// ==================== Pro Bono Models ====================

#[derive(Deserialize)]
pub struct GenerateProBonoRequest {
    pub lawyer_id: i32,
    pub description: Option<String>,
    pub expires_in_days: Option<i32>,
}

#[derive(Serialize)]
pub struct ProBonoCodeResponse {
    pub code: String,
    pub message: String,
    pub expires_at: Option<String>,
}

#[derive(Serialize)]
pub struct ProBonoCode {
    pub id: i32,
    pub code: String,
    pub description: Option<String>,
    pub is_used: bool,
    pub used_by_user_id: Option<i32>,
    pub created_at: NaiveDateTime,
    pub used_at: Option<NaiveDateTime>,
    pub expires_at: Option<NaiveDateTime>,
}

#[derive(Deserialize)]
pub struct ValidateProBonoRequest {
    pub code: String,
    pub lawyer_id: i32,
}

#[derive(Serialize)]
pub struct ValidateProBonoResponse {
    pub valid: bool,
    pub message: String,
    pub code_id: Option<i32>,
}

// ==================== Monthly Pro Bono Models ====================

#[derive(Deserialize)]
pub struct GenerateMonthlyProBonoRequest {
    pub lawyer_id: i32,
    pub description: Option<String>,
    pub valid_month: i32,
    pub valid_year: i32,
}

#[derive(Serialize)]
pub struct MonthlyProBonoCodeResponse {
    pub code: String,
    pub message: String,
    pub valid_month: i32,
    pub valid_year: i32,
    pub valid_period: String,
}

#[derive(Serialize)]
pub struct MonthlyProBonoCode {
    pub id: i32,
    pub code: String,
    pub description: Option<String>,
    pub valid_month: i32,
    pub valid_year: i32,
    pub valid_period: String,
    pub is_used: bool,
    pub used_by_user_id: Option<i32>,
    pub created_at: NaiveDateTime,
    pub used_at: Option<NaiveDateTime>,
}

#[derive(Deserialize)]
pub struct ValidateMonthlyProBonoRequest {
    pub code: String,
    pub lawyer_id: i32,
    pub user_id: i32,
}

#[derive(Serialize)]
pub struct ValidateMonthlyProBonoResponse {
    pub valid: bool,
    pub message: String,
    pub code_id: Option<i32>,
    pub restrictions: Option<ProBonoRestrictions>,
}

#[derive(Serialize)]
pub struct ProBonoRestrictions {
    pub already_used_this_month: bool,
    pub code_valid_for_month: String,
    pub current_month: String,
    pub can_use_now: bool,
    pub used_with_lawyer: Option<String>,
}
