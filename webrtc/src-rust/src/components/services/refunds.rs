//! Opens a `refund_requests` row for a cancelled paid booking (client- or lawyer-initiated).
//!
//! The platform never holds custody of a booking's funds: Lightning payments settle
//! directly into the lawyer's own wallet (see docs/LIGHTNING_PAYMENT_METHODS_COMPARISON.md),
//! and on-chain payments are forwarded to the lawyer within ~60s of confirmation. So a
//! refund here is lawyer-paid, platform-brokered: we snapshot how much and how the client
//! paid, and the paywall crate (separate binary, same DB) later mints a BOLT11 against the
//! client's own lightning address for the lawyer to pay from their own wallet.
//!
//! Manual-proof payments (screenshot or the lud16_manual_confirm sub-path) get no row at
//! all -- there's no automated verification for that rail, so client and lawyer are left to
//! resolve it directly, per product decision.

use sqlx::PgConnection;

/// What to snapshot for a refund, resolved from the booking's payment columns. `None` means
/// no refund is owed (pro-bono, or a manual-proof payment which is out of scope).
struct RefundSource {
    original_rail: &'static str,
    original_payment_tier: Option<String>,
    amount_sats: i64,
    source_invoice_id: Option<i32>,
    source_onchain_payment_id: Option<i32>,
}

/// Manual-verification tiers get no automated refund -- there's no reliable amount/paid
/// signal for them in the DB (the screenshot proof path never sets `invoices.paid`).
fn is_manual_tier(payment_tier: Option<&str>) -> bool {
    matches!(
        payment_tier,
        Some("lud16_manual_confirm") | Some("external_zap_only")
    )
}

/// Inspects the booking's payment columns and, if it was genuinely paid on an
/// automatically-refundable rail, inserts a `refund_requests` row. Returns `Ok(None)` when no
/// refund is owed (pro-bono, manual-proof, or a rail with no linked payment). Caller passes
/// the same transaction the booking cancellation is committed in, so the refund record and
/// the cancellation are atomic.
pub async fn open_refund_for_slot(
    conn: &mut PgConnection,
    slot_id: i64,
    cancelled_by: &str,
) -> Result<Option<i64>, sqlx::Error> {
    let slot = sqlx::query!(
        "SELECT s.client_id, s.lawyer_id, sp.payment_tier, sp.payment_proof_key, sp.invoice_id,
                sp.onchain_payment_id
         FROM public.lawyer_time_slots s
         LEFT JOIN public.slot_payments sp ON sp.slot_id = s.id
         WHERE s.id = $1",
        slot_id
    )
    .fetch_optional(&mut *conn)
    .await?;

    let Some(slot) = slot else {
        return Ok(None);
    };

    // Manual proof (screenshot) or a manual-verification tier: no automated refund path.
    if slot.payment_proof_key.is_some() || is_manual_tier(slot.payment_tier.as_deref()) {
        return Ok(None);
    }

    let source = if let Some(invoice_id) = slot.invoice_id {
        let invoice = sqlx::query!(
            "SELECT total_amount_sats, payment_tier, paid FROM invoices WHERE id = $1",
            invoice_id
        )
        .fetch_optional(&mut *conn)
        .await?;

        match invoice {
            Some(inv) if inv.paid.unwrap_or(false) => Some(RefundSource {
                original_rail: "lightning",
                original_payment_tier: inv.payment_tier,
                amount_sats: inv.total_amount_sats as i64,
                source_invoice_id: Some(invoice_id),
                source_onchain_payment_id: None,
            }),
            // Invoice row is gone (hard-deleted on expiry) or was never actually paid --
            // nothing to refund.
            _ => None,
        }
    } else if let Some(onchain_payment_id) = slot.onchain_payment_id {
        let payment = sqlx::query!(
            "SELECT amount_received_sats, paid FROM btcpay_onchain_payments WHERE id = $1",
            onchain_payment_id
        )
        .fetch_optional(&mut *conn)
        .await?;

        match payment {
            Some(p) if p.paid.unwrap_or(false) => Some(RefundSource {
                original_rail: "onchain",
                original_payment_tier: None,
                amount_sats: p.amount_received_sats.unwrap_or(0),
                source_invoice_id: None,
                source_onchain_payment_id: Some(onchain_payment_id),
            }),
            _ => None,
        }
    } else {
        // No invoice, no on-chain payment -- pro-bono. Nothing to refund.
        None
    };

    let Some(source) = source else {
        return Ok(None);
    };

    // Refund destination: the client's own stored lightning address, if they've set one.
    // If not, the row lands in `needs_client_lightning_address` and the client-facing UI
    // prompts for it (client-initiated cancel) or a notification asks them to add one
    // (lawyer-initiated cancel/decline).
    let client_lnaddr: Option<String> = if let Some(client_id) = slot.client_id {
        sqlx::query_scalar!(
            "SELECT lightning_contact FROM users WHERE id = $1",
            client_id as i32
        )
        .fetch_optional(&mut *conn)
        .await?
        .flatten()
    } else {
        None
    };

    let status = if client_lnaddr.is_some() {
        "pending"
    } else {
        "needs_client_lightning_address"
    };

    let row = sqlx::query!(
        "INSERT INTO refund_requests
            (slot_id, client_id, lawyer_id, original_rail, original_payment_tier, amount_sats,
             source_invoice_id, source_onchain_payment_id, cancelled_by, destination_lnaddr, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (slot_id) WHERE status <> 'cancelled' DO NOTHING
         RETURNING id",
        slot_id,
        slot.client_id,
        Some(slot.lawyer_id),
        source.original_rail,
        source.original_payment_tier,
        source.amount_sats,
        source.source_invoice_id,
        source.source_onchain_payment_id,
        cancelled_by,
        client_lnaddr,
        status
    )
    .fetch_optional(&mut *conn)
    .await?;

    Ok(row.map(|r| r.id))
}
