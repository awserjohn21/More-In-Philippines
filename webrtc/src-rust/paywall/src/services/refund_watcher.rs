//! Follows a lawyer's on-chain refund to the client's address until it confirms. When it stops,
//! a refund stays on "waiting to see it on the network" and the client never sees it confirm.
//! This runs when a lawyer presses "I have paid this refund" for a refund the client asked to
//! receive at a Bitcoin address, and the client keeps My Consultations open or comes back later.
//
// Called by the on-chain watcher on every pass, so both share one Electrum snapshot. The deciding
// logic is the pure `plan_refunds`, tested without a database or a server:
//
//   marked_paid -> confirming   a payment to the address, any amount, is in the mempool or was
//                               mined after the watch started
//   confirming  -> settled      the payment has the required confirmations
//   confirming  -> marked_paid  the payment vanished from the address history (reorg or replaced)
//
// A refund the watcher cannot read (a Lightning invoice, a mistyped or wrong-network address)
// settles on the lawyer's word instead, which is how every hand-paid refund closed before this.

use crate::services::electrum::{self, ChainSnapshot};
use crate::services::notifications::create_notification_once;
use crate::services::onchain_watcher::confirmations as onchain_confirmations;
use electrum_client::bitcoin::{Network, ScriptBuf, Txid};
use serde_json::json;
use sqlx::{Pool, Postgres, Row};
use std::collections::HashSet;
use std::str::FromStr;

#[derive(Clone, Debug, PartialEq)]
pub enum RefundState {
    MarkedPaid,
    Confirming { txid: Txid, confirmations: i64 },
}

#[derive(Clone, Debug)]
pub struct WatchedRefund {
    pub id: i64,
    pub script: ScriptBuf,
    /// The chain height when the destination was first seen. Anything mined at or below it is
    /// older than the refund and never matches; the mempool always does.
    pub from_height: i64,
    pub state: RefundState,
}

#[derive(Clone, Debug, PartialEq)]
pub enum RefundAction {
    Seen {
        id: i64,
        txid: Txid,
        received_sats: i64,
        confirmations: i64,
    },
    Confirmations {
        id: i64,
        confirmations: i64,
    },
    Confirmed {
        id: i64,
        confirmations: i64,
    },
    Reverted {
        id: i64,
    },
}

/// The script a client's pasted destination pays, or None when it is not an address for this
/// network (a Lightning invoice, a typo, a mainnet address on regtest).
pub fn refund_script(destination: &str, network: Network) -> Option<ScriptBuf> {
    electrum::parse_address(destination, network)
        .ok()
        .map(|a| a.script_pubkey())
}

/// Decides what changes for each watched refund, given one consistent snapshot of the chain.
pub fn plan_refunds(
    refunds: &[WatchedRefund],
    snapshot: &ChainSnapshot,
    required: i64,
) -> Vec<RefundAction> {
    // A payment already followed by a confirming refund is not offered to another refund to the
    // same address (a client refunded twice), or one transaction would settle both.
    let mut claimed: HashSet<(Txid, ScriptBuf)> = refunds
        .iter()
        .filter_map(|r| match &r.state {
            RefundState::Confirming { txid, .. } => Some((*txid, r.script.clone())),
            RefundState::MarkedPaid => None,
        })
        .collect();

    let mut actions = Vec::new();
    for r in refunds {
        let history = snapshot.histories.get(&r.script);
        match &r.state {
            RefundState::Confirming {
                txid,
                confirmations,
            } => {
                let height =
                    history.and_then(|h| h.iter().find(|e| e.txid == *txid).map(|e| e.height));
                match height {
                    None => actions.push(RefundAction::Reverted { id: r.id }),
                    Some(height) => {
                        let confs = onchain_confirmations(snapshot.tip_height, height);
                        if confs >= required {
                            actions.push(RefundAction::Confirmed {
                                id: r.id,
                                confirmations: confs,
                            });
                        } else if confs != *confirmations {
                            actions.push(RefundAction::Confirmations {
                                id: r.id,
                                confirmations: confs,
                            });
                        }
                    }
                }
            }
            RefundState::MarkedPaid => {
                let Some(history) = history else { continue };
                let found = history
                    .iter()
                    .filter(|e| electrum::is_eligible(e.height, r.from_height))
                    .filter(|e| !claimed.contains(&(e.txid, r.script.clone())))
                    .find_map(|e| {
                        let tx = snapshot.transactions.get(&e.txid)?;
                        let paid: i64 = tx
                            .output
                            .iter()
                            .filter(|o| o.script_pubkey == r.script)
                            .map(|o| o.value.to_sat() as i64)
                            .sum();
                        (paid > 0).then_some((e, paid))
                    });
                if let Some((entry, received_sats)) = found {
                    claimed.insert((entry.txid, r.script.clone()));
                    let confs = onchain_confirmations(snapshot.tip_height, entry.height);
                    actions.push(RefundAction::Seen {
                        id: r.id,
                        txid: entry.txid,
                        received_sats,
                        confirmations: confs,
                    });
                    if confs >= required {
                        actions.push(RefundAction::Confirmed {
                            id: r.id,
                            confirmations: confs,
                        });
                    }
                }
            }
        }
    }
    actions
}

/// Records the chain height the first time a refund with a destination is seen, so a payment the
/// lawyer made before pressing the button still counts. Only the paywall can read the chain.
pub async fn stamp_heights(db: &Pool<Postgres>, tip_height: i64) -> Result<(), String> {
    sqlx::query(
        "UPDATE refund_requests SET refund_watch_from_height = $1
          WHERE refund_watch_from_height IS NULL AND refund_destination IS NOT NULL
            AND original_rail = 'onchain' AND source_onchain_payment_id IS NOT NULL
            AND status IN ('pending', 'marked_paid')",
    )
    .bind(tip_height as i32)
    .execute(db)
    .await
    .map_err(|e| format!("could not stamp refund watch heights: {e}"))?;
    Ok(())
}

/// True when some refund still needs a height, so a pass fetches the chain tip even with nothing
/// else to watch.
pub async fn needs_stamp(db: &Pool<Postgres>) -> Result<bool, String> {
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM refund_requests
          WHERE refund_watch_from_height IS NULL AND refund_destination IS NOT NULL
            AND original_rail = 'onchain' AND source_onchain_payment_id IS NOT NULL
            AND status IN ('pending', 'marked_paid'))",
    )
    .fetch_one(db)
    .await
    .map_err(|e| format!("could not check refunds awaiting a height: {e}"))
}

/// Settles, on the lawyer's word, a marked-paid refund whose destination is not an address for
/// this network. Nothing on the chain can be followed for it, and leaving it would wait forever.
pub async fn settle_unwatchable(db: &Pool<Postgres>, network: Network) -> Result<(), String> {
    let rows = sqlx::query(
        "SELECT id, refund_destination FROM refund_requests
          WHERE status = 'marked_paid' AND original_rail = 'onchain'",
    )
    .fetch_all(db)
    .await
    .map_err(|e| format!("could not load marked-paid refunds: {e}"))?;
    for row in rows {
        let id: i64 = row.get("id");
        let destination: Option<String> = row.get("refund_destination");
        if destination.is_some_and(|d| refund_script(&d, network).is_some()) {
            continue;
        }
        let done = sqlx::query(
            "UPDATE refund_requests
                SET status = 'settled', settled_at = COALESCE(marked_paid_at, now()),
                    updated_at = now()
              WHERE id = $1 AND status = 'marked_paid'",
        )
        .bind(id)
        .execute(db)
        .await
        .map_err(|e| format!("could not settle refund {id}: {e}"))?;
        if done.rows_affected() > 0 {
            notify(db, id, Notice::Settled).await;
        }
    }
    Ok(())
}

/// Marked-paid and confirming refunds with a watch height, as the planner wants them.
pub async fn load_watched(
    db: &Pool<Postgres>,
    network: Network,
) -> Result<Vec<WatchedRefund>, String> {
    let rows = sqlx::query(
        "SELECT id, refund_destination, refund_watch_from_height, status, refund_txid,
                refund_confirmations
           FROM refund_requests
          WHERE status IN ('marked_paid', 'confirming') AND original_rail = 'onchain'
            AND refund_watch_from_height IS NOT NULL",
    )
    .fetch_all(db)
    .await
    .map_err(|e| format!("could not load watched refunds: {e}"))?;

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let id: i64 = row.get("id");
        let Some(script) = row
            .get::<Option<String>, _>("refund_destination")
            .and_then(|d| refund_script(&d, network))
        else {
            continue;
        };
        let txid = row
            .get::<Option<String>, _>("refund_txid")
            .and_then(|t| Txid::from_str(&t).ok());
        let state = match (row.get::<String, _>("status").as_str(), txid) {
            ("confirming", Some(txid)) => RefundState::Confirming {
                txid,
                confirmations: i64::from(row.get::<i32, _>("refund_confirmations")),
            },
            _ => RefundState::MarkedPaid,
        };
        out.push(WatchedRefund {
            id,
            script,
            from_height: i64::from(row.get::<i32, _>("refund_watch_from_height")),
            state,
        });
    }
    Ok(out)
}

/// Each update is guarded by the status it expects, so a concurrent change makes it a no-op.
pub async fn apply(
    db: &Pool<Postgres>,
    action: &RefundAction,
    required: i64,
) -> Result<(), sqlx::Error> {
    match action {
        RefundAction::Seen {
            id,
            txid,
            received_sats,
            confirmations,
        } => {
            let done = sqlx::query(
                "UPDATE refund_requests
                    SET status = 'confirming', refund_txid = $2, refund_received_sats = $3,
                        refund_confirmations = $4, refund_confirmations_required = $5,
                        updated_at = now()
                  WHERE id = $1 AND status = 'marked_paid'",
            )
            .bind(id)
            .bind(txid.to_string())
            .bind(received_sats)
            .bind(*confirmations as i32)
            .bind(required as i32)
            .execute(db)
            .await?;
            if done.rows_affected() > 0 {
                notify(db, *id, Notice::Seen).await;
            }
        }
        RefundAction::Confirmations { id, confirmations } => {
            sqlx::query(
                "UPDATE refund_requests SET refund_confirmations = $2, updated_at = now()
                  WHERE id = $1 AND status = 'confirming'",
            )
            .bind(id)
            .bind(*confirmations as i32)
            .execute(db)
            .await?;
        }
        RefundAction::Confirmed { id, confirmations } => {
            let done = sqlx::query(
                "UPDATE refund_requests
                    SET status = 'settled', refund_confirmations = $2, settled_at = now(),
                        updated_at = now()
                  WHERE id = $1 AND status = 'confirming'",
            )
            .bind(id)
            .bind(*confirmations as i32)
            .execute(db)
            .await?;
            if done.rows_affected() > 0 {
                notify(db, *id, Notice::Confirmed).await;
            }
        }
        RefundAction::Reverted { id } => {
            sqlx::query(
                "UPDATE refund_requests
                    SET status = 'marked_paid', refund_txid = NULL, refund_received_sats = NULL,
                        refund_confirmations = 0, refund_confirmations_required = NULL,
                        updated_at = now()
                  WHERE id = $1 AND status = 'confirming'",
            )
            .bind(id)
            .execute(db)
            .await?;
        }
    }
    Ok(())
}

enum Notice {
    Seen,
    Confirmed,
    Settled,
}

/// Best-effort: the refund has already moved on, and a failed notification must not undo that.
/// The kinds are bare literals because the main crate's `NotifType` is not importable here.
/// `create_notification_once` keeps a refund that reverts and is seen again from telling twice.
async fn notify(db: &Pool<Postgres>, refund_id: i64, notice: Notice) {
    let row = sqlx::query(
        "SELECT r.slot_id, r.client_id, r.lawyer_id, r.amount_sats, r.refund_received_sats,
                r.refund_txid, c.npub AS client_npub, l.npub AS lawyer_npub
           FROM refund_requests r
           LEFT JOIN users c ON c.id = r.client_id
           LEFT JOIN users l ON l.id = r.lawyer_id
          WHERE r.id = $1",
    )
    .bind(refund_id)
    .fetch_optional(db)
    .await;
    let row = match row {
        Ok(Some(row)) => row,
        Ok(None) => return,
        Err(e) => {
            eprintln!("[refund watcher] could not load refund {refund_id} to notify: {e}");
            return;
        }
    };
    // slot_id: the reference is the refund id, but a lawyer's refund notice opens the booking.
    let body = json!({
        "slot_id": row.get::<i64, _>("slot_id"),
        "lawyer_npub": row.get::<Option<String>, _>("lawyer_npub"),
        "client_npub": row.get::<Option<String>, _>("client_npub"),
        "amount_sats": row.get::<i64, _>("amount_sats"),
        "received_sats": row.get::<Option<i64>, _>("refund_received_sats"),
        "txid": row.get::<Option<String>, _>("refund_txid"),
    })
    .to_string();

    let mut tell = vec![];
    match notice {
        Notice::Seen => tell.push((
            row.get::<Option<i64>, _>("client_id"),
            "refund_seen",
            "Refund on the network",
        )),
        Notice::Settled => tell.push((
            row.get::<Option<i64>, _>("client_id"),
            "refund_settled",
            "Refund sent",
        )),
        Notice::Confirmed => {
            tell.push((
                row.get::<Option<i64>, _>("client_id"),
                "refund_confirmed",
                "Refund confirmed",
            ));
            tell.push((
                row.get::<Option<i64>, _>("lawyer_id"),
                "refund_confirmed",
                "Refund confirmed",
            ));
        }
    }
    for (recipient, kind, title) in tell {
        let Some(recipient) = recipient else { continue };
        if let Err(e) =
            create_notification_once(db, recipient as i32, kind, title, Some(&body), refund_id)
                .await
        {
            eprintln!("[refund watcher] {kind} notification for refund {refund_id} failed: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::electrum::HistoryEntry;
    use electrum_client::bitcoin::absolute::LockTime;
    use electrum_client::bitcoin::transaction::Version;
    use electrum_client::bitcoin::{Amount, Transaction, TxOut};

    const REGTEST_P2WPKH: &str = "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080";

    fn script(byte: u8) -> ScriptBuf {
        ScriptBuf::from_bytes(vec![0x00, 0x14, byte, byte, byte])
    }

    fn tx_paying(outputs: &[(ScriptBuf, i64)], salt: u32) -> Transaction {
        Transaction {
            version: Version::TWO,
            lock_time: LockTime::from_consensus(salt),
            input: vec![],
            output: outputs
                .iter()
                .map(|(s, sats)| TxOut {
                    value: Amount::from_sat(*sats as u64),
                    script_pubkey: s.clone(),
                })
                .collect(),
        }
    }

    fn marked_paid(id: i64, s: &ScriptBuf, from_height: i64) -> WatchedRefund {
        WatchedRefund {
            id,
            script: s.clone(),
            from_height,
            state: RefundState::MarkedPaid,
        }
    }

    fn confirming(id: i64, s: &ScriptBuf, txid: Txid, confirmations: i64) -> WatchedRefund {
        WatchedRefund {
            id,
            script: s.clone(),
            from_height: 100,
            state: RefundState::Confirming {
                txid,
                confirmations,
            },
        }
    }

    fn snapshot(tip: i64, history: &[(&ScriptBuf, &Transaction, i32)]) -> ChainSnapshot {
        let mut snap = ChainSnapshot {
            tip_height: tip,
            ..Default::default()
        };
        for (s, tx, height) in history {
            let txid = tx.compute_txid();
            snap.histories
                .entry((*s).clone())
                .or_default()
                .push(HistoryEntry {
                    txid,
                    height: *height,
                });
            snap.transactions.insert(txid, (*tx).clone());
        }
        snap
    }

    #[test]
    fn refund_script_parses_regtest_address() {
        assert!(refund_script(REGTEST_P2WPKH, Network::Regtest).is_some());
    }

    #[test]
    fn refund_script_rejects_invoice_and_garbage() {
        assert!(refund_script("lnbc500u1pjexampleinvoice", Network::Regtest).is_none());
        assert!(refund_script("not-an-address", Network::Regtest).is_none());
        assert!(refund_script(REGTEST_P2WPKH, Network::Bitcoin).is_none());
    }

    #[test]
    fn a_payment_of_any_amount_after_watch_start_is_seen() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 49_000)], 1);
        let snap = snapshot(105, &[(&s, &tx, 103)]);
        assert_eq!(
            plan_refunds(&[marked_paid(7, &s, 100)], &snap, 3),
            vec![
                RefundAction::Seen {
                    id: 7,
                    txid: tx.compute_txid(),
                    received_sats: 49_000,
                    confirmations: 3
                },
                RefundAction::Confirmed {
                    id: 7,
                    confirmations: 3
                }
            ]
        );
    }

    #[test]
    fn a_mempool_payment_is_seen_with_zero_confirmations() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let snap = snapshot(105, &[(&s, &tx, 0)]);
        assert_eq!(
            plan_refunds(&[marked_paid(7, &s, 100)], &snap, 3),
            vec![RefundAction::Seen {
                id: 7,
                txid: tx.compute_txid(),
                received_sats: 50_000,
                confirmations: 0
            }]
        );
    }

    #[test]
    fn a_payment_mined_at_or_before_watch_start_is_ignored() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let snap = snapshot(105, &[(&s, &tx, 100)]);
        assert!(plan_refunds(&[marked_paid(7, &s, 100)], &snap, 3).is_empty());
    }

    #[test]
    fn outputs_to_the_same_address_in_one_tx_are_summed() {
        let s = script(1);
        let tx = tx_paying(
            &[(s.clone(), 20_000), (script(9), 5), (s.clone(), 30_000)],
            1,
        );
        let snap = snapshot(105, &[(&s, &tx, 0)]);
        match &plan_refunds(&[marked_paid(7, &s, 100)], &snap, 3)[0] {
            RefundAction::Seen { received_sats, .. } => assert_eq!(*received_sats, 50_000),
            other => panic!("expected Seen, got {other:?}"),
        }
    }

    #[test]
    fn seen_then_enough_confirmations_is_confirmed() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let txid = tx.compute_txid();
        let snap = snapshot(103, &[(&s, &tx, 102)]);
        assert_eq!(
            plan_refunds(&[confirming(7, &s, txid, 1)], &snap, 2),
            vec![RefundAction::Confirmed {
                id: 7,
                confirmations: 2
            }]
        );
        assert_eq!(
            plan_refunds(&[confirming(7, &s, txid, 1)], &snap, 3),
            vec![RefundAction::Confirmations {
                id: 7,
                confirmations: 2
            }]
        );
    }

    #[test]
    fn already_deep_payment_is_seen_and_confirmed_at_once() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let snap = snapshot(110, &[(&s, &tx, 105)]);
        let actions = plan_refunds(&[marked_paid(7, &s, 100)], &snap, 3);
        assert!(matches!(
            actions[0],
            RefundAction::Seen {
                confirmations: 6,
                ..
            }
        ));
        assert_eq!(
            actions[1],
            RefundAction::Confirmed {
                id: 7,
                confirmations: 6
            }
        );
    }

    #[test]
    fn unchanged_confirmations_produce_no_write() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let snap = snapshot(103, &[(&s, &tx, 102)]);
        assert!(plan_refunds(&[confirming(7, &s, tx.compute_txid(), 2)], &snap, 3).is_empty());
    }

    #[test]
    fn a_vanished_transaction_reverts() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let snap = snapshot(103, &[]);
        assert_eq!(
            plan_refunds(&[confirming(7, &s, tx.compute_txid(), 1)], &snap, 3),
            vec![RefundAction::Reverted { id: 7 }]
        );
    }

    #[test]
    fn one_payment_never_settles_two_refunds() {
        let s = script(1);
        let tx = tx_paying(&[(s.clone(), 50_000)], 1);
        let snap = snapshot(105, &[(&s, &tx, 0)]);
        let actions = plan_refunds(
            &[marked_paid(7, &s, 100), marked_paid(8, &s, 100)],
            &snap,
            3,
        );
        assert_eq!(actions.len(), 1);
        assert!(matches!(actions[0], RefundAction::Seen { id: 7, .. }));
    }
}
