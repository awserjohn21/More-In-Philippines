// src/models.rs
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

// ==================== Split Payment Models ====================

#[derive(Deserialize)]
pub struct SplitPaymentQuery {
    pub lawyer_id: i32,
}

#[derive(Deserialize)]
pub struct CheckSplitPaymentQuery {
    pub session_id: i32,
}

#[derive(Serialize)]
pub struct SplitPaymentResponse {
    pub session_id: i32,
    pub attorney_invoice: String, // BOLT11 — client pays directly to lawyer
    pub attorney_fee_sats: i32,
    pub attorney_qr: String, // SVG
    pub attorney_verify: bool, // true if LUD-21 verify URL is available
    pub platform_invoice: String, // BOLT11
    pub platform_fee_sats: i32,
    pub platform_qr: String, // SVG
    pub expires_at: String, // ISO 8601
}

#[derive(Deserialize)]
pub struct AckAttorneyPaidRequest {
    pub session_id: i32,
}

#[derive(Deserialize)]
pub struct CancelSplitPaymentRequest {
    pub session_id: i32,
}

#[derive(Serialize)]
pub struct CheckSplitPaymentResponse {
    pub platform_paid: bool,
    pub attorney_paid: Option<bool>, // None = verify not supported by lawyer's wallet
    pub payment_complete: bool,      // both legs paid — booking can be created (awaiting attorney confirmation)
    pub declined: bool,              // attorney declined the booking
    pub expired: bool,
    pub cancelled: bool,             // client cancelled before paying the attorney
    pub refund_url: Option<String>,  // BTCPay pull-payment claim page for the platform fee
    pub refund_lnurl: Option<String>, // LNURL-withdraw (bech32) for the refund — scan to claim
    pub refund_qr: Option<String>,   // SVG QR of the LNURL-withdraw
    pub meeting_link: Option<String>, // released ONLY after the attorney confirms
    pub expires_in_secs: Option<i64>,
}