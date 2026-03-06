use crate::models::{AlbyInvoiceResponse, AlbyPayInvoiceResponse};
use reqwest::Client;
use serde_json::json;

pub async fn generate_invoice(
    client: &Client,
    hub_url: &str,
    hub_token: &str,
    amount_sats: i32,
    description: &str,
) -> Result<(String, String), String> {
    println!(
        "📡 Calling Alby Hub API to create invoice for {} sats",
        amount_sats
    );

    let response = client
        .post(format!("{}/invoices", hub_url))
        .header("Authorization", format!("Bearer {}", hub_token))
        .header("Content-Type", "application/json")
        .json(&json!({
            "amount": amount_sats,
            "description": description
        }))
        .send()
        .await
        .map_err(|e| format!("Failed to call Alby Hub API: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response
            .text()
            .await
            .unwrap_or_else(|_| "Unknown error".to_string());
        return Err(format!("Alby Hub API error {}: {}", status, error_text));
    }

    let invoice_data: AlbyInvoiceResponse = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse Alby Hub response: {}", e))?;

    println!(
        "✅ Created Alby Hub invoice with payment_hash: {}",
        &invoice_data.payment_hash[..16]
    );

    Ok((invoice_data.payment_request, invoice_data.payment_hash))
}

pub async fn pay_invoice(
    client: &Client,
    hub_url: &str,
    hub_token: &str,
    invoice: &str,
) -> Result<String, String> {
    println!("💸 Paying invoice via Alby Hub: {}...", &invoice[..20]);

    let response = client
        .post(format!("{}/payments/bolt11", hub_url))
        .header("Authorization", format!("Bearer {}", hub_token))
        .header("Content-Type", "application/json")
        .json(&json!({ "invoice": invoice }))
        .send()
        .await
        .map_err(|e| format!("Failed to call Alby Hub pay API: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response
            .text()
            .await
            .unwrap_or_else(|_| "Unknown error".to_string());
        return Err(format!("Alby Hub pay API error {}: {}", status, error_text));
    }

    let payment_data: AlbyPayInvoiceResponse = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse Alby Hub pay response: {}", e))?;

    println!(
        "✅ Payment successful! Preimage: {}",
        &payment_data.preimage[..16]
    );

    Ok(payment_data.preimage)
}
