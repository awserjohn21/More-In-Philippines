// src/models.rs
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

// ==================== Invoice Models ====================

#[derive(Deserialize)]
pub struct InvoiceQuery {
    pub lawyer_id: i64,
    pub return_url: Option<String>,
}

#[derive(Deserialize)]
pub struct CheckQuery {
    pub invoice_id: i32,
}

#[derive(Deserialize)]
pub struct ConfirmManualPaymentQuery {
    pub invoice_id: i32,
    pub preimage: String, // hex-encoded, 32 bytes
}

#[derive(Serialize)]
pub struct InvoiceResponse {
    pub id: i32,
    //pub invoice: String,
    pub wallet: String,
    pub checkout_url: String,
    pub bolt11: String,
    pub qr_svg: String,
    pub message: String,
    pub consultation_fee_sats: i32,
    //pub platform_fee_sats: i32,
    //pub platform_fee_percentage: f64,
    //pub amount_forwarded_to_lawyer_sats: i32,
    pub total_amount_sats: i32,
    //specify if lightning or onchain, especially on on-chain fallback
    pub payment_method: String,
    //specific row if lightning goes to on-chain fallback
    pub address: String,
    pub lightning_payment_hash: String, // from invoices.lawyer_payment_hash
    // Reusable BOLT12 offer, if the lawyer has one configured — a supplementary way to
    // pay, decoupled from the verification tiers above (see users.bolt12_offer).
    pub bolt12_offer: Option<String>,
    // QR for bolt12_offer above, shown as the PRIMARY QR when present (bolt11's QR
    // becomes the fallback).
    pub bolt12_qr_svg: Option<String>,
    // Lawyer's own wallet provider's public pay/zap page (e.g. https://getalby.com/name),
    // only set when lightning_contact is a lud16 address on an allowlisted domain — see
    // services::zap_providers. Payment there can't be tied back to this invoice, so the
    // frontend routes to manual proof review instead of polling.
    pub external_zap_url: Option<String>,
    // Display name of the provider above (e.g. "Alby"), for UI copy.
    pub external_zap_provider: Option<String>,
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
pub struct ProBonoSettingsResponse {
    pub annual_limit: i32,
    pub valid_year: i32,
    pub generated_count: i32,
    pub remaining: i32,
}

#[derive(Deserialize)]
pub struct UpdateProBonoLimitRequest {
    pub annual_limit: i32,
}

#[derive(Serialize)]
pub struct MonthlyProBonoCode {
    pub id: i32,
    pub code: Option<String>,
    pub description: Option<String>,
    pub valid_month: i32,
    pub valid_year: i32,
    pub valid_period: String,
    pub is_used: bool,
    pub used_by_user_id: Option<i32>,
    pub created_at: DateTime<Utc>,
    pub used_at: Option<DateTime<Utc>>,
    pub counts_toward_limit: bool,
    pub reserved_client_npub: Option<String>,
}

#[derive(Deserialize)]
pub struct ValidateMonthlyProBonoRequest {
    pub code: String,
    pub lawyer_id: i32,
    /// Deliberately unused server-side — the handler derives the caller's identity from
    /// the bearer token instead, so a client can't probe another user's monthly-usage
    /// status by supplying an arbitrary id here. Kept only so older frontend builds that
    /// still send it deserialize without a body-shape change.
    #[allow(dead_code)]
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
