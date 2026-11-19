//! Opens the refund record when a paid booking is cancelled, by the client or the lawyer.
//! It notes how much the client paid and how, so the right refund can follow: an old
//! Lightning payment is refunded through the lawyer's minted invoice; an on-chain or XBTPay
//! Lightning payment waits for the client to paste where the money should go, and a payment
//! that was seen but not yet confirmed waits for that confirmation first. The lawyer always
//! pays from their own wallet; MoreInLaw never holds the money. This runs when a booking is
//! cancelled or declined; a user would report "I cancelled but no refund shows", "the refund
//! asks for a Lightning address although I paid on-chain", or a refund for the wrong amount.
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
    /// Fixed for the relayed rails; `None` for the LNURL rail, whose status depends on
    /// whether the client has a Lightning address on file.
    status: Option<&'static str>,
}

/// The payment columns a refund decision for a `btcpay_onchain_payments` row needs.
pub(crate) struct OnchainRow {
    pub paid: bool,
    pub paid_via: Option<String>,
    pub watch_status: Option<String>,
    pub amount_received_sats: Option<i64>,
}

/// Which rail to refund on, the status the refund starts in, and the amount. `None` means
/// nothing to refund. A paid row with no `paid_via` predates migration 134 and is on-chain;
/// a static-address payment the watcher has seen but not confirmed is refundable once it
/// confirms, so its refund waits rather than being dropped (the money is already with the
/// lawyer by then).
pub(crate) fn onchain_refund(row: &OnchainRow) -> Option<(&'static str, &'static str, i64)> {
    let amount = row.amount_received_sats.unwrap_or(0);
    if row.paid {
        let rail = match row.paid_via.as_deref() {
            Some("lightning") => "lightning",
            _ => "onchain",
        };
        return Some((rail, "needs_client_destination", amount));
    }
    if row.watch_status.as_deref() == Some("seen") {
        return Some(("onchain", "awaiting_original_confirmation", amount));
    }
    None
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
                status: None,
            }),
            // Invoice row is gone (hard-deleted on expiry) or was never actually paid --
            // nothing to refund.
            _ => None,
        }
    } else if let Some(onchain_payment_id) = slot.onchain_payment_id {
        let payment = sqlx::query!(
            "SELECT amount_received_sats, paid, paid_via, watch_status
             FROM btcpay_onchain_payments WHERE id = $1",
            onchain_payment_id
        )
        .fetch_optional(&mut *conn)
        .await?;

        payment
            .and_then(|p| {
                onchain_refund(&OnchainRow {
                    paid: p.paid.unwrap_or(false),
                    paid_via: p.paid_via,
                    watch_status: p.watch_status,
                    amount_received_sats: p.amount_received_sats,
                })
            })
            .map(|(rail, status, amount_sats)| RefundSource {
                original_rail: rail,
                original_payment_tier: None,
                amount_sats,
                source_invoice_id: None,
                source_onchain_payment_id: Some(onchain_payment_id),
                status: Some(status),
            })
    } else {
        // No invoice, no on-chain payment -- pro-bono. Nothing to refund.
        None
    };

    let Some(source) = source else {
        return Ok(None);
    };

    // LNURL rail only: the client's own stored lightning address, if they've set one. If not,
    // the row lands in `needs_client_lightning_address` and the client-facing UI prompts for
    // it (client-initiated cancel) or a notification asks them to add one (lawyer-initiated
    // cancel/decline). The relayed rails ask the client for a destination through
    // `refund_actions` instead, so the address on file is not consulted.
    let client_lnaddr: Option<String> = match (source.status, slot.client_id) {
        (None, Some(client_id)) => sqlx::query_scalar!(
            "SELECT lightning_contact FROM users WHERE id = $1",
            client_id as i32
        )
        .fetch_optional(&mut *conn)
        .await?
        .flatten(),
        _ => None,
    };

    let status = match source.status {
        Some(status) => status,
        None if client_lnaddr.is_some() => "pending",
        None => "needs_client_lightning_address",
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

#[cfg(test)]
mod tests {
    use super::*;

    fn row(paid: bool, paid_via: Option<&str>, watch_status: Option<&str>) -> OnchainRow {
        OnchainRow {
            paid,
            paid_via: paid_via.map(str::to_string),
            watch_status: watch_status.map(str::to_string),
            amount_received_sats: Some(50_000),
        }
    }

    #[test]
    fn onchain_refund_paid_onchain_needs_destination() {
        assert_eq!(
            onchain_refund(&row(true, Some("onchain"), Some("confirmed"))),
            Some(("onchain", "needs_client_destination", 50_000))
        );
    }

    #[test]
    fn onchain_refund_paid_lightning_needs_destination_on_lightning_rail() {
        assert_eq!(
            onchain_refund(&row(true, Some("lightning"), None)),
            Some(("lightning", "needs_client_destination", 50_000))
        );
    }

    #[test]
    fn onchain_refund_null_paid_via_counts_as_onchain() {
        assert_eq!(
            onchain_refund(&row(true, None, None)),
            Some(("onchain", "needs_client_destination", 50_000))
        );
    }

    #[test]
    fn onchain_refund_seen_unpaid_waits_for_confirmation() {
        assert_eq!(
            onchain_refund(&row(false, Some("onchain"), Some("seen"))),
            Some(("onchain", "awaiting_original_confirmation", 50_000))
        );
    }

    #[test]
    fn onchain_refund_awaiting_or_expired_is_none() {
        assert_eq!(
            onchain_refund(&row(false, Some("onchain"), Some("awaiting"))),
            None
        );
        assert_eq!(
            onchain_refund(&row(false, Some("onchain"), Some("expired"))),
            None
        );
        assert_eq!(onchain_refund(&row(false, None, None)), None);
        let mut no_amount = row(true, None, None);
        no_amount.amount_received_sats = None;
        assert_eq!(
            onchain_refund(&no_amount),
            Some(("onchain", "needs_client_destination", 0))
        );
    }
}
